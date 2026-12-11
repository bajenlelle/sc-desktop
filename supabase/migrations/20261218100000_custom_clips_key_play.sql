-- Custom clips: the play a clip is named by (docs/custom-clips.md, "How it reads").
--
-- A coach's own clip without a name is called by its key play, the play it is
-- about ("Trea i"), as that play's own row is, and the clip is anchored to that
-- play (custom_clips.anchor_event_id, inside the clip). A player reads only the
-- plays behind the clips shared with them (current_user_visible_clip_keys), so
-- the anchor play of a custom clip in a playlist they can read now counts too.
-- One play per clip, and inside a clip they can already watch; nothing else of
-- the game is opened.

CREATE OR REPLACE FUNCTION current_user_visible_clip_keys()
RETURNS TABLE (match_id text, event_id bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT pc.match_id, pc.event_id
    FROM playlist_clips pc
   WHERE pc.playlist_id IN (SELECT current_user_visible_playlist_ids())
     AND pc.match_id IS NOT NULL
     AND pc.event_id IS NOT NULL
  UNION ALL
  SELECT cc.match_id, cc.anchor_event_id
    FROM custom_clips cc
   WHERE cc.id IN (SELECT current_user_visible_custom_clip_ids())
     AND cc.anchor_event_id IS NOT NULL;
$$;

-- CREATE OR REPLACE keeps the function's grants as they were.
GRANT EXECUTE ON FUNCTION current_user_visible_clip_keys() TO authenticated;
