-- Custom clips, the players' side (docs/custom-clips.md).
--
-- A player reads a game through the playlists shared with them:
-- current_user_visible_match_ids() was the games of the plays in those
-- playlists. A coach's own clip is no play (its row has no event_id), so a
-- game a player has only custom clips of stayed unreadable: its name, its sync
-- and its marks, which the player's row needs to say where in the game the
-- clip is ("Clip · Q2 4:31") and which game it is from.
--
-- The games of the custom clips in the playlists the caller can read now
-- count too. Nothing else is opened: the game's plays stay readable only
-- through the play rows (current_user_visible_clip_keys, unchanged).

CREATE OR REPLACE FUNCTION current_user_visible_match_ids()
RETURNS SETOF text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT match_id FROM current_user_visible_clip_keys()
  UNION
  SELECT pc.match_id
    FROM playlist_clips pc
   WHERE pc.playlist_id IN (SELECT current_user_visible_playlist_ids())
     AND pc.custom_clip_id IS NOT NULL
     AND pc.match_id IS NOT NULL;
$$;
GRANT EXECUTE ON FUNCTION current_user_visible_match_ids() TO authenticated;
