-- Highlight framings: what Claude saw of a player in a play's frames (the highlight-frame function's observation),
-- kept by the recording's fingerprint as the hard cuts are (video_cut_scans, 20261125100000), so a play is framed
-- once: opening a highlight again, a second computer, or a teammate's coach with the same BasketTV replay all get
-- the framing without a new model call (2026-12-02, the highlight editor, step 6).
--
-- A row is one play of one player in one recording: the feed's person id and the play's event id (the league
-- feed's own numbers, the same in every copy of the game), the stretch of the recording that was sampled (absolute
-- seconds; the frames were taken at 4 a second over it, packages/shared/lib/highlight-framing.ts sampleTimes) and
-- the raw observation. The app turns the observation into the 9:16 pan, so better smoothing applies to old rows
-- without a new call. `prompt_version` lets a changed prompt ignore older rows.
--
-- Access is RPC only, as for the cut scans: the recording's fingerprint is what finds a row. The app writes a row
-- after a successful framing; a wrong row can at worst give a poorer pan for that one play.
-- This file must sort after every migration applied on the target (see 20261202100000).

CREATE TABLE highlight_framings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint_key     text NOT NULL,
  fingerprint_version smallint NOT NULL DEFAULT 1,
  duration_ms         integer NOT NULL CHECK (duration_ms > 0),
  frame_hashes        bit(64)[] NOT NULL,
  person_id           text NOT NULL CHECK (person_id ~ '^[0-9]{1,12}$'),
  event_id            bigint NOT NULL CHECK (event_id > 0),
  window_start        double precision NOT NULL CHECK (window_start >= 0),
  window_end          double precision NOT NULL,
  observation         jsonb NOT NULL CHECK (jsonb_typeof(observation) = 'object' AND octet_length(observation::text) <= 16384),
  prompt_version      smallint NOT NULL DEFAULT 1,
  framed_by           uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  hidden_at           timestamptz,                         -- platform-admin moderation
  CONSTRAINT highlight_framings_window_check CHECK (window_end > window_start AND window_end - window_start <= 30),
  UNIQUE (fingerprint_key, person_id, event_id, prompt_version, framed_by)
);

CREATE INDEX highlight_framings_lookup_idx ON highlight_framings (duration_ms, person_id) WHERE hidden_at IS NULL;

ALTER TABLE highlight_framings ENABLE ROW LEVEL SECURITY;   -- no policies: RPC access only
REVOKE ALL ON highlight_framings FROM anon, authenticated;

-- The framings of this player's plays in this recording, closest fingerprint first, the caller's own ahead of
-- others' at the same distance. The app applies the exact match rule (HINT_MATCH in
-- packages/shared/lib/video-fingerprint.ts) and takes the first row per play.
CREATE OR REPLACE FUNCTION find_highlight_framings(
  p_duration_ms integer,
  p_hashes text[],
  p_person_id text,
  p_prompt_version smallint DEFAULT 1
)
RETURNS TABLE (
  event_id bigint,
  window_start double precision,
  window_end double precision,
  observation jsonb,
  is_mine boolean,
  distances integer[],
  duration_delta_ms integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_n int := COALESCE(cardinality(p_hashes), 0);
  v_bits bit(64)[] := '{}';
  i int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF v_n < 1 OR v_n > 8 OR p_duration_ms IS NULL OR p_duration_ms <= 0 THEN
    RAISE EXCEPTION 'invalid_fingerprint';
  END IF;
  IF p_person_id IS NULL OR p_person_id !~ '^[0-9]{1,12}$' THEN RAISE EXCEPTION 'invalid_person'; END IF;
  FOR i IN 1..v_n LOOP
    IF p_hashes[i] !~ '^[0-9a-f]{16}$' THEN RAISE EXCEPTION 'invalid_fingerprint'; END IF;
    v_bits[i] := ('x' || p_hashes[i])::bit(64);
  END LOOP;

  RETURN QUERY
  WITH dist AS (
    SELECT f.event_id, f.window_start, f.window_end, f.observation, (f.framed_by = v_uid) AS is_mine,
           ARRAY(SELECT bit_count(f.frame_hashes[k] # v_bits[k])
                 FROM generate_series(1, LEAST(cardinality(f.frame_hashes), v_n)) AS k)::integer[] AS distances,
           (f.duration_ms - p_duration_ms) AS duration_delta_ms,
           f.created_at
    FROM highlight_framings f
    WHERE f.hidden_at IS NULL
      AND f.fingerprint_version = 1
      AND f.prompt_version = p_prompt_version
      AND f.person_id = p_person_id
      AND abs(f.duration_ms - p_duration_ms) <= 5000
  )
  SELECT d.event_id, d.window_start, d.window_end, d.observation, d.is_mine, d.distances, d.duration_delta_ms
  FROM dist d
  WHERE (SELECT sum(x) FROM unnest(d.distances) AS x) <= 20 * cardinality(d.distances)
  ORDER BY (SELECT sum(x) FROM unnest(d.distances) AS x) ASC, d.is_mine DESC, d.created_at DESC
  LIMIT 500;
END;
$$;

REVOKE ALL ON FUNCTION find_highlight_framings(integer, text[], text, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION find_highlight_framings(integer, text[], text, smallint) TO authenticated;

-- The caller's framing of a play, written after the model answered; framing the same play again (same key)
-- replaces the caller's earlier row.
CREATE OR REPLACE FUNCTION save_highlight_framing(
  p_fingerprint_key text,
  p_duration_ms integer,
  p_hashes text[],
  p_person_id text,
  p_event_id bigint,
  p_window_start double precision,
  p_window_end double precision,
  p_observation jsonb,
  p_prompt_version smallint DEFAULT 1
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_n int := COALESCE(cardinality(p_hashes), 0);
  v_bits bit(64)[] := '{}';
  v_id uuid;
  i int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF p_fingerprint_key IS NULL OR p_fingerprint_key !~ '^[0-9a-f]{64}$'
     OR v_n < 1 OR v_n > 8 OR p_duration_ms IS NULL OR p_duration_ms <= 0 THEN
    RAISE EXCEPTION 'invalid_fingerprint';
  END IF;
  IF p_person_id IS NULL OR p_person_id !~ '^[0-9]{1,12}$' THEN RAISE EXCEPTION 'invalid_person'; END IF;
  IF p_event_id IS NULL OR p_event_id <= 0 THEN RAISE EXCEPTION 'invalid_event'; END IF;
  IF p_window_start IS NULL OR p_window_end IS NULL OR p_window_start < 0 OR p_window_end <= p_window_start
     OR p_window_end - p_window_start > 30 OR p_window_end > p_duration_ms / 1000.0 + 5 THEN
    RAISE EXCEPTION 'invalid_window';
  END IF;
  -- IS DISTINCT FROM: a missing key gives NULL, and `<>` with NULL lets it through.
  IF p_observation IS NULL OR jsonb_typeof(p_observation) <> 'object' OR jsonb_typeof(p_observation->'frames') IS DISTINCT FROM 'array'
     OR octet_length(p_observation::text) > 16384 THEN
    RAISE EXCEPTION 'invalid_observation';
  END IF;
  FOR i IN 1..v_n LOOP
    IF p_hashes[i] !~ '^[0-9a-f]{16}$' THEN RAISE EXCEPTION 'invalid_fingerprint'; END IF;
    v_bits[i] := ('x' || p_hashes[i])::bit(64);
  END LOOP;

  INSERT INTO highlight_framings (fingerprint_key, fingerprint_version, duration_ms, frame_hashes, person_id, event_id,
                                  window_start, window_end, observation, prompt_version, framed_by)
  VALUES (p_fingerprint_key, 1, p_duration_ms, v_bits, p_person_id, p_event_id,
          p_window_start, p_window_end, p_observation, COALESCE(p_prompt_version, 1), v_uid)
  ON CONFLICT (fingerprint_key, person_id, event_id, prompt_version, framed_by) DO UPDATE
    SET duration_ms  = EXCLUDED.duration_ms,
        frame_hashes = EXCLUDED.frame_hashes,
        window_start = EXCLUDED.window_start,
        window_end   = EXCLUDED.window_end,
        observation  = EXCLUDED.observation,
        updated_at   = now()
  RETURNING highlight_framings.id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION save_highlight_framing(text, integer, text[], text, bigint, double precision, double precision, jsonb, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION save_highlight_framing(text, integer, text[], text, bigint, double precision, double precision, jsonb, smallint) TO authenticated;
