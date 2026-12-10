-- What the desktop's Games page reads without opening a game, kept where it
-- belongs (docs/game-view.md, "The Games page"):
--
-- 1. matches.final_score {home, away}: the game's final score by its plays,
--    the same for every coach with the game. Written with the game (saveMatch,
--    the cloud-games function); filled in here for every game already imported.
-- 2. cloud_game_videos.cuts: a cloud copy's hard cuts, searched once by the
--    cloud-games job and shared by every coach who has the game, beside its
--    length (duration_s). Read through cloud_video_facts, by the keys of the
--    caller's own cloud games, so a desktop never reads the copy's frames to
--    find out its length or its jumps.
--
-- The sync-dependent readings (jumps left, quarters overlapping, plays past
-- the end) stay per coach in matches.library_summary (20261211100000), since
-- each coach has a sync of their own.

ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS final_score jsonb;

UPDATE public.matches m
SET final_score = jsonb_build_object('home', s.home, 'away', s.away)
FROM (
  SELECT match_id, max(score_home) AS home, max(score_away) AS away
  FROM public.play_by_play_events
  GROUP BY match_id
  HAVING max(score_home) IS NOT NULL AND max(score_away) IS NOT NULL
) s
WHERE m.id = s.match_id AND m.final_score IS NULL;

ALTER TABLE public.cloud_game_videos ADD COLUMN IF NOT EXISTS cuts real[];

-- The job records a copy's cuts once it has searched them (at the copy, or later for one copied before this).
CREATE OR REPLACE FUNCTION record_cloud_video_cuts(p_slug text, p_cuts real[])
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT is_tipoff_bot() THEN RAISE EXCEPTION 'not_batch_user'; END IF;
  IF p_slug IS NULL OR p_slug !~ '^[a-z0-9]{4,32}$' THEN RAISE EXCEPTION 'invalid_game'; END IF;
  IF p_cuts IS NULL OR cardinality(p_cuts) > 5000 THEN RAISE EXCEPTION 'invalid_cuts'; END IF;
  UPDATE cloud_game_videos SET cuts = p_cuts, updated_at = now() WHERE baskettv_slug = p_slug;
END;
$$;
REVOKE ALL ON FUNCTION record_cloud_video_cuts(text, real[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION record_cloud_video_cuts(text, real[]) TO authenticated;

-- Copies in the libraries whose cuts nobody has searched yet, oldest first, for the job.
CREATE OR REPLACE FUNCTION list_cloud_videos_without_cuts(p_limit integer)
RETURNS TABLE (baskettv_slug text, r2_key text, duration_s double precision)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT is_tipoff_bot() THEN RAISE EXCEPTION 'not_batch_user'; END IF;
  RETURN QUERY
    SELECT v.baskettv_slug, v.r2_key, v.duration_s
    FROM cloud_game_videos v
    WHERE v.status = 'ready' AND v.r2_key IS NOT NULL AND v.cuts IS NULL
    ORDER BY v.created_at
    LIMIT least(greatest(coalesce(p_limit, 1), 1), 20);
END;
$$;
REVOKE ALL ON FUNCTION list_cloud_videos_without_cuts(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION list_cloud_videos_without_cuts(integer) TO authenticated;

-- A cloud copy's length and cuts, for the caller's own cloud games only (the rule play_url keeps).
CREATE OR REPLACE FUNCTION cloud_video_facts(p_keys text[])
RETURNS TABLE (r2_key text, duration_s double precision, cuts real[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF p_keys IS NULL OR cardinality(p_keys) > 500 THEN RAISE EXCEPTION 'invalid_keys'; END IF;
  RETURN QUERY
    SELECT DISTINCT ON (v.r2_key) v.r2_key, v.duration_s, v.cuts
    FROM cloud_game_videos v
    WHERE v.r2_key = ANY (p_keys)
      AND v.status = 'ready'
      AND EXISTS (SELECT 1 FROM matches m WHERE m.user_id = v_uid AND m.video_url = 'cloud:' || v.r2_key)
    ORDER BY v.r2_key, v.updated_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION cloud_video_facts(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cloud_video_facts(text[]) TO authenticated;
