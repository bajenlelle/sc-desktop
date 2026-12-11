-- Custom clips in scouting reports (docs/custom-clips.md, step 7): a coach's
-- own clip is a report clip like a play's, so a report may hold its file, and
-- the files a report leaves behind (revoked, taken down, swept) may be queued
-- for the purge.
--
-- A coach's own clip file is clips/<matchId>/c-<uuid>_s<start>_e<end>.mp4
-- (lib/clip-timing.ts customClipShipKey; presign-upload's CLIP_KEY and the
-- shared REPORT_CLIP_KEY take it since 20261215100000). Three places held the
-- play's key alone, and each takes both from here, as one pattern:
--
--   ^clips/[A-Za-z0-9-]{1,64}/
--     ( [0-9]{1,12}_pre-?[0-9]{1,4}\.[0-9]_post-?[0-9]{1,4}\.[0-9](_s[0-9]{1,6}\.[0-9])?      a play's
--     | c-<uuid>_s[0-9]{1,6}\.[0-9]_e[0-9]{1,6}\.[0-9] )                                    a coach's own
--   \.mp4$
--
--   1. media_deletions' storage_key check (20261029100000);
--   2. _queue_media_deletion, which ignores anything else (20261029100000);
--   3. publish_scouting_report's clip key check (latest: 20261102100000,
--      otherwise verbatim).
--
-- Every released app publishes play keys only, which still pass. Probes:
-- supabase/tests/scouting_reports.sh, "a coach's own clip".

-- ---------------------------------------------------------------------------
-- 1. The purge queue's key check
-- ---------------------------------------------------------------------------
-- The column's check was declared inline, so its name is Postgres's; drop it
-- by what it checks rather than by a name it may not have.
DO $$
DECLARE
  v_name text;
BEGIN
  FOR v_name IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.media_deletions'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%storage_key%'
  LOOP
    EXECUTE format('ALTER TABLE public.media_deletions DROP CONSTRAINT %I', v_name);
  END LOOP;
END;
$$;

ALTER TABLE media_deletions
  ADD CONSTRAINT media_deletions_storage_key_check
  CHECK (storage_key ~ '^clips/[A-Za-z0-9-]{1,64}/([0-9]{1,12}_pre-?[0-9]{1,4}\.[0-9]_post-?[0-9]{1,4}\.[0-9](_s[0-9]{1,6}\.[0-9])?|c-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}_s[0-9]{1,6}\.[0-9]_e[0-9]{1,6}\.[0-9])\.mp4$');

-- ---------------------------------------------------------------------------
-- 2. Queueing a clip file for the purge
-- ---------------------------------------------------------------------------
-- Queues a clip key for the purge; anything that isn't a clip key is ignored.
-- True when the key is (now or already) queued. Internal: the report's
-- revoke, takedown and sweep call it, nobody else.
CREATE OR REPLACE FUNCTION _queue_media_deletion(p_key text, p_reason text DEFAULT 'replaced')
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_key IS NULL
     OR p_key !~ '^clips/[A-Za-z0-9-]{1,64}/([0-9]{1,12}_pre-?[0-9]{1,4}\.[0-9]_post-?[0-9]{1,4}\.[0-9](_s[0-9]{1,6}\.[0-9])?|c-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}_s[0-9]{1,6}\.[0-9]_e[0-9]{1,6}\.[0-9])\.mp4$' THEN
    RETURN false;
  END IF;
  INSERT INTO media_deletions (storage_key, reason)
  VALUES (p_key, CASE WHEN p_reason IN ('cleared', 'removed') THEN p_reason ELSE 'replaced' END)
  ON CONFLICT (storage_key) DO NOTHING;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION _queue_media_deletion(text, text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Publishing
-- ---------------------------------------------------------------------------
-- As 20261102100000, with the clip key check taking a coach's own clip's key.
--
-- What invalid_content means: version 1, an array of at most 60 sections each
-- with an array of blocks, at most 300 clips, every clip key a shipped clip
-- file's key (a play's or a coach's own clip's) and every poster key one of
-- the caller's own highlights/<user>/<uuid>.jpg files.
--
--   not_authenticated, not_owner, license_locked, report_limit_reached
--   (DETAIL: the live report in the way), invalid_content.
CREATE OR REPLACE FUNCTION publish_scouting_report(
  p_playlist_id uuid,
  p_title       text,
  p_content     jsonb,
  p_content_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_title     text := btrim(COALESCE(p_title, ''));
  v_org       uuid;
  v_blocker   jsonb;
  v_clip_keys text[];
  v_bad       integer;
  v_id        uuid;
  v_expires   timestamptz;
  v_created   boolean;
  v_clip_re   constant text := '^clips/[A-Za-z0-9-]{1,64}/([0-9]{1,12}_pre-?[0-9]{1,4}\.[0-9]_post-?[0-9]{1,4}\.[0-9](_s[0-9]{1,6}\.[0-9])?|c-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}_s[0-9]{1,6}\.[0-9]_e[0-9]{1,6}\.[0-9])\.mp4$';
  v_uuid      constant text := '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM playlists WHERE id = p_playlist_id AND user_id = v_uid) THEN
    RAISE EXCEPTION 'not_owner';
  END IF;

  v_org := _playlist_club_org(p_playlist_id);
  IF v_org IS NOT NULL AND org_license_state(v_org) = 'locked' THEN
    RAISE EXCEPTION 'license_locked';
  END IF;

  -- A free plan shares one live report at a time. The lock keeps two publishes
  -- at once from both passing the check.
  IF _export_tier_for_playlist(p_playlist_id) = 'free' THEN
    PERFORM pg_advisory_xact_lock(hashtext('publish_scouting_report:' || v_uid::text));
    v_blocker := _scouting_report_blocker(v_uid, p_playlist_id);
    IF v_blocker IS NOT NULL THEN
      RAISE EXCEPTION 'report_limit_reached' USING DETAIL = v_blocker::text;
    END IF;
  END IF;

  -- Shape. The sections and their blocks are checked as arrays before they
  -- are expanded, so a malformed body is invalid_content, not a stray error.
  IF char_length(v_title) NOT BETWEEN 1 AND 120
     OR p_content_key IS NULL OR char_length(p_content_key) NOT BETWEEN 1 AND 64
     OR p_content IS NULL OR jsonb_typeof(p_content) <> 'object'
     OR octet_length(p_content::text) > 262144
     OR p_content->>'v' IS DISTINCT FROM '1'
     OR jsonb_typeof(p_content->'header') IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_content->'sections') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_content->'sections') > 60 THEN
    RAISE EXCEPTION 'invalid_content';
  END IF;

  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(p_content->'sections') s
   WHERE jsonb_typeof(s) IS DISTINCT FROM 'object'
      OR jsonb_typeof(s->'blocks') IS DISTINCT FROM 'array';
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'invalid_content';
  END IF;

  -- Clips: at most 300, each with a key of the shape presign-upload admits.
  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(p_content->'sections') s,
         jsonb_array_elements(s->'blocks') b
   WHERE b->>'kind' = 'clip';
  IF v_bad > 300 THEN
    RAISE EXCEPTION 'invalid_content';
  END IF;

  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(p_content->'sections') s,
         jsonb_array_elements(s->'blocks') b
   WHERE b->>'kind' = 'clip'
     AND (jsonb_typeof(b->'clipKey') IS DISTINCT FROM 'string' OR (b->>'clipKey') !~ v_clip_re);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'invalid_content';
  END IF;

  -- Posters: absent, null, or the caller's own highlights/<user>/<uuid>.jpg.
  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(p_content->'sections') s,
         jsonb_array_elements(s->'blocks') b
   WHERE b->>'kind' = 'clip'
     AND (b ? 'posterKey')
     AND jsonb_typeof(b->'posterKey') <> 'null'
     AND (jsonb_typeof(b->'posterKey') <> 'string'
          OR (b->>'posterKey') !~ ('^highlights/' || v_uid::text || '/' || v_uuid || '\.jpg$'));
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'invalid_content';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT b->>'clipKey'), '{}') INTO v_clip_keys
    FROM jsonb_array_elements(p_content->'sections') s,
         jsonb_array_elements(s->'blocks') b
   WHERE b->>'kind' = 'clip';

  INSERT INTO scouting_reports AS r (user_id, playlist_id, title, content, content_key, clip_keys, expires_at)
  VALUES (v_uid, p_playlist_id, v_title, p_content, p_content_key, v_clip_keys, now() + interval '30 days')
  ON CONFLICT (playlist_id) WHERE revoked_at IS NULL AND playlist_id IS NOT NULL
  DO UPDATE SET title       = EXCLUDED.title,
                content     = EXCLUDED.content,
                content_key = EXCLUDED.content_key,
                clip_keys   = EXCLUDED.clip_keys,
                updated_at  = now(),
                expires_at  = EXCLUDED.expires_at
          WHERE r.user_id = v_uid
  RETURNING r.id, r.expires_at, (r.xmax = 0) INTO v_id, v_expires, v_created;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'not_owner';
  END IF;

  RETURN jsonb_build_object('id', v_id, 'expires_at', v_expires, 'created', v_created);
END;
$$;

GRANT EXECUTE ON FUNCTION publish_scouting_report(uuid, text, jsonb, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION publish_scouting_report(uuid, text, jsonb, text) FROM PUBLIC, anon;
