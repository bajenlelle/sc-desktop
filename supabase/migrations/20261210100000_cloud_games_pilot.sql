-- Cloud games pilot (scripts/cloud-games, .github/workflows/cloud-games.yml,
-- supabase/functions/cloud-games, packages/shared/lib/cloud-games.ts):
-- a league's BasketTV replays copied to the private R2 bucket and put into
-- chosen coaches' libraries as ordinary matches whose video_url is
-- `cloud:<key>`. One row here per BasketTV game the job has handled, so a run
-- skips what is done and retries the rest. Written only by the batch bot (the
-- tip-off bot, is_tipoff_bot()) through the RPCs below; the match rows are
-- written by the edge function with the service role, one per coach.
--
-- The config is app_config 'cloud_games_pilot' (JSON text, parsed by
-- parseCloudGamesConfig). It ships switched off with no coaches; set it by
-- hand, e.g.
--   UPDATE app_config SET value = jsonb_set(value::jsonb, '{recipients}',
--     '[{"orgId":"<org>","userId":"<coach>"}]')::text WHERE key = 'cloud_games_pilot';

CREATE TABLE cloud_game_videos (
  baskettv_slug     text PRIMARY KEY,
  channel           text NOT NULL,
  game_start_at     timestamptz,
  home_team         text,
  away_team         text,
  genius_match_id   bigint,
  competition_id    integer,
  r2_key            text,
  bytes             bigint,
  duration_s        double precision,
  trim_start_s      double precision,
  tipoff_video_s    double precision,
  tipoff_confidence real,
  status            text NOT NULL CHECK (status IN ('ready', 'waiting', 'failed')),
  error             text,
  attempts          integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cloud_game_videos_updated_at_idx ON cloud_game_videos (updated_at DESC);
-- RPC-only: RLS on, no policies, nothing granted to clients.
ALTER TABLE cloud_game_videos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE cloud_game_videos FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE cloud_game_videos TO service_role;

INSERT INTO app_config (key, value) VALUES (
  'cloud_games_pilot',
  '{"enabled":false,"channel":"basketettan-herr","group":"norra-basketettan-herr","competitionId":50039,"leagueId":"basketettan-herr","seasonId":"2026-27","stageId":"regular","seasonStart":"2026-08-01","recipients":[]}'
)
ON CONFLICT (key) DO NOTHING;

-- The pilot's config, for the job.
CREATE OR REPLACE FUNCTION cloud_games_config()
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT is_tipoff_bot() THEN RAISE EXCEPTION 'not_batch_user'; END IF;
  RETURN (SELECT value FROM app_config WHERE key = 'cloud_games_pilot');
END;
$$;
REVOKE ALL ON FUNCTION cloud_games_config() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cloud_games_config() TO authenticated;

-- What the job already knows about these games.
CREATE OR REPLACE FUNCTION list_cloud_game_videos(p_slugs text[])
RETURNS TABLE (baskettv_slug text, status text, attempts integer, r2_key text, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT is_tipoff_bot() THEN RAISE EXCEPTION 'not_batch_user'; END IF;
  IF p_slugs IS NULL OR cardinality(p_slugs) > 2000 THEN RAISE EXCEPTION 'invalid_game'; END IF;
  RETURN QUERY
    SELECT v.baskettv_slug, v.status, v.attempts, v.r2_key, v.updated_at
    FROM cloud_game_videos v
    WHERE v.baskettv_slug = ANY (p_slugs);
END;
$$;
REVOKE ALL ON FUNCTION list_cloud_game_videos(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION list_cloud_game_videos(text[]) TO authenticated;

-- Outcome of one game; a later call for the same game replaces it and counts another attempt.
CREATE OR REPLACE FUNCTION record_cloud_game_video(
  p_slug text,
  p_channel text,
  p_status text,
  p_game_start_at timestamptz DEFAULT NULL,
  p_home_team text DEFAULT NULL,
  p_away_team text DEFAULT NULL,
  p_genius_match_id bigint DEFAULT NULL,
  p_competition_id integer DEFAULT NULL,
  p_r2_key text DEFAULT NULL,
  p_bytes bigint DEFAULT NULL,
  p_duration_s double precision DEFAULT NULL,
  p_trim_start_s double precision DEFAULT NULL,
  p_tipoff_video_s double precision DEFAULT NULL,
  p_tipoff_confidence real DEFAULT NULL,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT is_tipoff_bot() THEN RAISE EXCEPTION 'not_batch_user'; END IF;
  IF p_slug IS NULL OR p_slug !~ '^[a-z0-9]{4,32}$' THEN RAISE EXCEPTION 'invalid_game'; END IF;
  IF p_channel IS NULL OR p_channel !~ '^[a-z0-9-]{2,64}$' THEN RAISE EXCEPTION 'invalid_channel'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('ready', 'waiting', 'failed') THEN RAISE EXCEPTION 'invalid_status'; END IF;
  IF p_r2_key IS NOT NULL AND p_r2_key !~ '^[a-z0-9]{10,40}/cloud-games/[a-z0-9-]{1,60}/[a-z0-9]{4,20}\.mp4$' THEN RAISE EXCEPTION 'invalid_key'; END IF;

  INSERT INTO cloud_game_videos AS v (
    baskettv_slug, channel, status, game_start_at, home_team, away_team, genius_match_id, competition_id,
    r2_key, bytes, duration_s, trim_start_s, tipoff_video_s, tipoff_confidence, error
  ) VALUES (
    p_slug, p_channel, p_status, p_game_start_at, left(p_home_team, 120), left(p_away_team, 120), p_genius_match_id, p_competition_id,
    p_r2_key, p_bytes, p_duration_s, p_trim_start_s, p_tipoff_video_s, p_tipoff_confidence, left(p_error, 500)
  )
  ON CONFLICT (baskettv_slug) DO UPDATE SET
    channel = EXCLUDED.channel, status = EXCLUDED.status, game_start_at = EXCLUDED.game_start_at,
    home_team = EXCLUDED.home_team, away_team = EXCLUDED.away_team,
    genius_match_id = coalesce(EXCLUDED.genius_match_id, v.genius_match_id),
    competition_id = coalesce(EXCLUDED.competition_id, v.competition_id),
    r2_key = coalesce(EXCLUDED.r2_key, v.r2_key), bytes = coalesce(EXCLUDED.bytes, v.bytes),
    duration_s = coalesce(EXCLUDED.duration_s, v.duration_s),
    trim_start_s = coalesce(EXCLUDED.trim_start_s, v.trim_start_s),
    tipoff_video_s = coalesce(EXCLUDED.tipoff_video_s, v.tipoff_video_s),
    tipoff_confidence = coalesce(EXCLUDED.tipoff_confidence, v.tipoff_confidence),
    error = EXCLUDED.error,
    attempts = v.attempts + 1, updated_at = now();
END;
$$;
REVOKE ALL ON FUNCTION record_cloud_game_video(text, text, text, timestamptz, text, text, bigint, integer, text, bigint, double precision, double precision, double precision, real, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION record_cloud_game_video(text, text, text, timestamptz, text, text, bigint, integer, text, bigint, double precision, double precision, double precision, real, text) TO authenticated;
