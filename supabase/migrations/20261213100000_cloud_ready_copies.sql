-- Cloud games: what a share run needs to put copies already in the cloud into a newly added coach's library
-- without downloading or uploading anything (scripts/cloud-games --share, docs/cloud-games.md).
-- Batch bot only, like list_cloud_game_videos. p_slugs null = every ready copy.

CREATE OR REPLACE FUNCTION list_ready_cloud_copies(p_slugs text[] DEFAULT NULL)
RETURNS TABLE (
  baskettv_slug text,
  r2_key text,
  genius_match_id bigint,
  game_start_at timestamptz,
  duration_s double precision,
  tipoff_video_s double precision,
  cuts real[]
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT is_tipoff_bot() THEN RAISE EXCEPTION 'not_batch_user'; END IF;
  IF p_slugs IS NOT NULL AND cardinality(p_slugs) > 2000 THEN RAISE EXCEPTION 'invalid_game'; END IF;
  RETURN QUERY
    SELECT v.baskettv_slug, v.r2_key, v.genius_match_id::bigint, v.game_start_at, v.duration_s::double precision,
           v.tipoff_video_s::double precision, v.cuts
    FROM cloud_game_videos v
    WHERE v.status = 'ready'
      AND v.r2_key IS NOT NULL
      AND v.genius_match_id IS NOT NULL
      AND (p_slugs IS NULL OR v.baskettv_slug = ANY (p_slugs))
    ORDER BY v.game_start_at;
END;
$$;

REVOKE ALL ON FUNCTION list_ready_cloud_copies(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION list_ready_cloud_copies(text[]) TO authenticated;
