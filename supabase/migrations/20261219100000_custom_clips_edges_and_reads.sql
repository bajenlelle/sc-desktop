-- Custom clips: edges set by hand, the key play as its own fact, and the reads
-- of what a caller may see worked out once (docs/custom-clips.md).
--
-- 1. edges_set: the coach moved a clip's edges against the footage (or cut it
--    by hand). Such a clip stays where it was saved when the sync changes: the
--    footage doesn't move when a tip-off or a play's place is corrected. A
--    proposal saved as it was still follows the sync by its anchor.
-- 2. anchor_is_key: the anchor is the play inside the clip that it is about,
--    which names it ("Trea i"); false for the play nearest a clip with no play
--    inside. Clips saved before carry it where their anchor was inside them.
-- 3. The anchor's second (anchor_at) is now measured under the game's sync,
--    not a play's own place: the apps write it so. Nothing to change here.
-- 4. current_user_visible_clip_keys and current_user_visible_match_ids read
--    the caller's playlists once (they read them three times since
--    20261216/20261218), and only a key play of a custom clip is opened.
-- 5. A coach's own clip can only be stamped with a space they are in.

ALTER TABLE custom_clips
  ADD COLUMN IF NOT EXISTS edges_set boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS anchor_is_key boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN custom_clips.edges_set IS
  'The coach set its edges by hand: it stays where it was saved when the sync changes.';
COMMENT ON COLUMN custom_clips.anchor_is_key IS
  'The anchor is the play inside the clip that names it (its key play).';

UPDATE custom_clips
   SET anchor_is_key = true
 WHERE anchor_event_id IS NOT NULL
   AND anchor_at BETWEEN start_s - 0.05 AND end_s + 0.05;

CREATE OR REPLACE FUNCTION current_user_visible_clip_keys()
RETURNS TABLE (match_id text, event_id bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  WITH rows AS MATERIALIZED (
    SELECT pc.match_id, pc.event_id, pc.custom_clip_id
      FROM playlist_clips pc
     WHERE pc.playlist_id IN (SELECT current_user_visible_playlist_ids())
       AND pc.match_id IS NOT NULL
  )
  SELECT r.match_id, r.event_id FROM rows r WHERE r.event_id IS NOT NULL
  UNION ALL
  SELECT cc.match_id, cc.anchor_event_id
    FROM rows r
    JOIN custom_clips cc ON cc.id = r.custom_clip_id
   WHERE cc.anchor_is_key AND cc.anchor_event_id IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION current_user_visible_match_ids()
RETURNS SETOF text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT pc.match_id
    FROM playlist_clips pc
   WHERE pc.playlist_id IN (SELECT current_user_visible_playlist_ids())
     AND pc.match_id IS NOT NULL
     AND (pc.event_id IS NOT NULL OR pc.custom_clip_id IS NOT NULL);
$$;

-- CREATE OR REPLACE keeps both functions' grants as they were.
GRANT EXECUTE ON FUNCTION current_user_visible_clip_keys() TO authenticated;
GRANT EXECUTE ON FUNCTION current_user_visible_match_ids() TO authenticated;

DROP POLICY IF EXISTS custom_clips_own ON custom_clips;
CREATE POLICY custom_clips_own ON custom_clips
  FOR ALL
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND match_id IN (SELECT current_user_owned_match_ids())
    AND (org_id IS NULL OR org_id IN (SELECT m.org_id FROM org_memberships m WHERE m.user_id = (SELECT auth.uid())))
  );
