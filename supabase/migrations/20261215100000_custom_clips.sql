-- Custom clips: a coach's own clip of any stretch of a game, not tied to a
-- play (docs/custom-clips.md). Personal to the coach per space, as labels are;
-- others see one only inside a playlist they can read.
--
-- A playlist holds one as a row of item_type 'custom': match_id set, event_id
-- NULL, item_id = the clip's id (the text cards' unique index and the
-- reorder's item_id branch serve it). Every released app reads such a row
-- through its clip branch, which drops a row without an event_id, so it is
-- never shown, reordered or deleted by them (a row whose play merely can't be
-- found would be: the desktop's editor hides it and its next reorder deletes
-- it, which is why a custom clip is no fake play).
--
-- Labels stay one kind: clip_label_assignments takes custom_clip_id beside
-- event_id, exactly one of the two. Watched state gets its own table: the
-- released players upsert clip_views on its primary key, which must stay.
-- move_to_club carries the clips and their labels to the club.

-- ---------------------------------------------------------------------------
-- 1. The clips
-- ---------------------------------------------------------------------------
CREATE TABLE custom_clips (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id          uuid REFERENCES organizations(id) ON DELETE CASCADE,
  match_id        text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  -- Seconds in the game's video when the clip was saved. A resync moves the
  -- clip with its anchor play: read it at start + (the anchor's time now -
  -- anchor_at) (lib/custom-clip.ts). No anchor: a game without plays placed.
  start_s         numeric(9,3) NOT NULL CHECK (start_s >= 0),
  end_s           numeric(9,3) NOT NULL,
  anchor_event_id bigint,
  anchor_at       numeric(9,3),
  name            text CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 120),
  -- Who is in it: [{teamNumber, playerId, pno, name}] (lib/custom-clip.ts).
  players         jsonb NOT NULL DEFAULT '[]'
                  CHECK (jsonb_typeof(players) = 'array' AND jsonb_array_length(players) <= 15 AND octet_length(players::text) <= 4096),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT custom_clips_range_check CHECK (end_s > start_s AND end_s - start_s <= 600),
  CONSTRAINT custom_clips_anchor_check CHECK ((anchor_event_id IS NULL) = (anchor_at IS NULL))
);

CREATE INDEX custom_clips_owner_idx ON custom_clips (user_id, org_id, match_id);
CREATE INDEX custom_clips_match_idx ON custom_clips (match_id);

COMMENT ON TABLE custom_clips IS
  'A coach''s own clip of a stretch of a game, not tied to a play; see lib/custom-clip.ts and docs/custom-clips.md';

-- ---------------------------------------------------------------------------
-- 2. Playlist rows
-- ---------------------------------------------------------------------------
ALTER TABLE playlist_clips
  ADD COLUMN custom_clip_id uuid REFERENCES custom_clips(id) ON DELETE CASCADE;

ALTER TABLE playlist_clips
  ADD CONSTRAINT playlist_clips_custom_check CHECK (
    (item_type = 'custom') = (custom_clip_id IS NOT NULL)
    AND (
      item_type <> 'custom'
      OR (match_id IS NOT NULL AND event_id IS NULL AND item_id = custom_clip_id::text)
    )
  );

CREATE INDEX playlist_clips_custom_idx ON playlist_clips (custom_clip_id) WHERE custom_clip_id IS NOT NULL;

COMMENT ON COLUMN playlist_clips.custom_clip_id IS
  'A custom clip (item_type ''custom''): its row in custom_clips; item_id holds the same id as text.';

-- The custom clips in the playlists the caller can read (as current_user_visible_clip_keys).
CREATE OR REPLACE FUNCTION current_user_visible_custom_clip_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT pc.custom_clip_id
    FROM playlist_clips pc
   WHERE pc.playlist_id IN (SELECT current_user_visible_playlist_ids())
     AND pc.custom_clip_id IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION current_user_visible_custom_clip_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION current_user_visible_custom_clip_ids() TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Who may do what
-- ---------------------------------------------------------------------------
ALTER TABLE custom_clips ENABLE ROW LEVEL SECURITY;

-- The coach's own, and only on a game of theirs.
CREATE POLICY custom_clips_own ON custom_clips
  FOR ALL
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND match_id IN (SELECT current_user_owned_match_ids()));

-- Anyone who can read a playlist that holds it.
CREATE POLICY custom_clips_read ON custom_clips
  FOR SELECT
  USING (id IN (SELECT current_user_visible_custom_clip_ids()));

REVOKE TRUNCATE, REFERENCES, TRIGGER ON custom_clips FROM authenticated;
REVOKE ALL ON custom_clips FROM anon;

-- A foreign key is checked past RLS: without these a coach could put another
-- coach's clip (by its id) into a playlist or a label and read it through it.
CREATE POLICY playlist_clips_custom_own ON playlist_clips AS RESTRICTIVE
  FOR INSERT
  WITH CHECK (custom_clip_id IS NULL OR custom_clip_id IN (SELECT id FROM custom_clips WHERE user_id = (SELECT auth.uid())));

CREATE POLICY playlist_clips_custom_own_update ON playlist_clips AS RESTRICTIVE
  FOR UPDATE
  WITH CHECK (custom_clip_id IS NULL OR custom_clip_id IN (SELECT id FROM custom_clips WHERE user_id = (SELECT auth.uid())));

-- ---------------------------------------------------------------------------
-- 4. Labels: one kind, on a play or on a custom clip
-- ---------------------------------------------------------------------------
ALTER TABLE clip_label_assignments ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE clip_label_assignments
  ADD COLUMN custom_clip_id uuid REFERENCES custom_clips(id) ON DELETE CASCADE;
ALTER TABLE clip_label_assignments
  ADD CONSTRAINT cla_clip_check CHECK ((event_id IS NULL) <> (custom_clip_id IS NULL));

CREATE UNIQUE INDEX cla_unique_custom
  ON clip_label_assignments (user_id, org_id, custom_clip_id, label_id)
  WHERE custom_clip_id IS NOT NULL;

CREATE POLICY cla_custom_own ON clip_label_assignments AS RESTRICTIVE
  FOR INSERT
  WITH CHECK (custom_clip_id IS NULL OR custom_clip_id IN (SELECT id FROM custom_clips WHERE user_id = (SELECT auth.uid())));

-- ---------------------------------------------------------------------------
-- 5. Watched
-- ---------------------------------------------------------------------------
CREATE TABLE custom_clip_views (
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  playlist_id    uuid NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  custom_clip_id uuid NOT NULL REFERENCES custom_clips(id) ON DELETE CASCADE,
  watched_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, playlist_id, custom_clip_id)
);

CREATE INDEX custom_clip_views_playlist_user_idx ON custom_clip_views (playlist_id, user_id);

ALTER TABLE custom_clip_views ENABLE ROW LEVEL SECURITY;

-- One's own, for a clip in a playlist one can read.
CREATE POLICY custom_clip_views_own ON custom_clip_views
  FOR ALL
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND playlist_id IN (SELECT current_user_visible_playlist_ids())
    AND custom_clip_id IN (SELECT current_user_visible_custom_clip_ids())
  );

-- The playlist's owner sees who watched (as clip_views_owner_read).
CREATE POLICY custom_clip_views_owner_read ON custom_clip_views
  FOR SELECT
  USING (playlist_id IN (SELECT id FROM playlists WHERE user_id = (SELECT auth.uid())));

REVOKE TRUNCATE, REFERENCES, TRIGGER ON custom_clip_views FROM authenticated;
REVOKE ALL ON custom_clip_views FROM anon;

-- ---------------------------------------------------------------------------
-- 6. Reordering finds a custom row by item_id (as a text card)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reorder_playlist_items(
  p_playlist_id uuid,
  p_items       jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item jsonb;
BEGIN
  -- Verify caller owns the playlist
  IF NOT EXISTS (
    SELECT 1 FROM playlists
    WHERE id = p_playlist_id AND user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not_owner';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF (v_item->>'item_type') IN ('text', 'player', 'custom') THEN
      UPDATE playlist_clips
         SET position = (v_item->>'position')::integer,
             group_id = (v_item->>'group_id')
       WHERE playlist_id = p_playlist_id
         AND item_id     = (v_item->>'item_id');
    ELSE
      UPDATE playlist_clips
         SET position = (v_item->>'position')::integer,
             group_id = (v_item->>'group_id')
       WHERE playlist_id = p_playlist_id
         AND match_id    = (v_item->>'match_id')
         AND event_id    = (v_item->>'event_id')::bigint;
    END IF;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Moving to a club carries the clips and their labels
-- ---------------------------------------------------------------------------
-- Same body as 20261101100000, with the custom clips moved (4b), their labels
-- carried, and the merge check covering them.
CREATE OR REPLACE FUNCTION move_to_club(
  p_target_org   uuid,
  p_match_ids    text[] DEFAULT '{}',
  p_playlist_ids uuid[] DEFAULT '{}',
  p_folder_ids   uuid[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid          uuid := (SELECT auth.uid());
  v_personal     uuid;
  v_match_ids    text[];
  v_playlist_ids uuid[];
  v_folder_ids   uuid[];
  v_folders      uuid[];  -- selected personal folders and their subtrees
  v_need         uuid[];  -- personal folders whose path the club needs
  v_playlists    uuid[];
  v_matches      text[];
  v_move         text[] := '{}';
  v_merge        jsonb  := '{}';  -- personal match id → club match id
  v_separate     jsonb  := '[]';
  v_fmap         jsonb  := '{}';  -- personal folder id → club folder id
  v_parent       uuid;
  v_club_folder  uuid;
  v_progress     boolean;
  v_n            integer;
  v_labels_created      integer := 0;
  v_custom_clips_moved  integer := 0;
  v_assignments_moved   integer := 0;
  v_folders_created     integer := 0;
  v_folders_reused      integer := 0;
  v_shares_removed      integer := 0;
  v_clips_repointed     integer := 0;
  v_move_id      uuid;
  v_counts       jsonb;
  r              record;
BEGIN
  v_personal := _move_to_club_gate(v_uid, p_target_org);

  SELECT COALESCE(array_agg(DISTINCT x), '{}') INTO v_match_ids
  FROM unnest(COALESCE(p_match_ids, '{}')) x WHERE x IS NOT NULL;
  SELECT COALESCE(array_agg(DISTINCT x), '{}') INTO v_playlist_ids
  FROM unnest(COALESCE(p_playlist_ids, '{}')) x WHERE x IS NOT NULL;
  SELECT COALESCE(array_agg(DISTINCT x), '{}') INTO v_folder_ids
  FROM unnest(COALESCE(p_folder_ids, '{}')) x WHERE x IS NOT NULL;

  IF cardinality(v_match_ids) + cardinality(v_playlist_ids) + cardinality(v_folder_ids) = 0 THEN
    RAISE EXCEPTION 'nothing_to_move';
  END IF;
  -- Keeps one call well inside the 8 s statement timeout.
  IF cardinality(v_match_ids) > 500 OR cardinality(v_playlist_ids) > 1000 OR cardinality(v_folder_ids) > 500 THEN
    RAISE EXCEPTION 'too_many';
  END IF;

  -- One move per user at a time: two tabs moving overlapping content would
  -- otherwise mirror the same folders twice.
  PERFORM pg_advisory_xact_lock(hashtext('move_to_club:' || v_uid::text));

  -- 1. Every id asked for must be the caller's and in their personal space.
  IF EXISTS (
    SELECT 1 FROM unnest(v_match_ids) AS x(id)
    LEFT JOIN matches m ON m.id = x.id
    WHERE m.id IS NULL OR m.user_id <> v_uid OR (m.org_id IS NOT NULL AND m.org_id <> v_personal)
  ) OR EXISTS (
    SELECT 1 FROM unnest(v_playlist_ids) AS x(id)
    LEFT JOIN playlists p ON p.id = x.id
    WHERE p.id IS NULL OR p.user_id <> v_uid OR (p.org_id IS NOT NULL AND p.org_id <> v_personal)
  ) OR EXISTS (
    SELECT 1 FROM unnest(v_folder_ids) AS x(id)
    LEFT JOIN playlist_folders f ON f.id = x.id
    WHERE f.id IS NULL OR f.user_id <> v_uid OR (f.org_id IS NOT NULL AND f.org_id <> v_personal)
  ) THEN
    RAISE EXCEPTION 'not_movable';
  END IF;

  IF EXISTS (SELECT 1 FROM matches WHERE id = ANY(v_match_ids) AND is_demo) THEN
    RAISE EXCEPTION 'demo_not_movable';
  END IF;

  -- 2. Expand: folders → subtrees → their playlists → the playlists' games.
  WITH RECURSIVE sub AS (
    SELECT id FROM playlist_folders WHERE id = ANY(v_folder_ids)
    UNION
    SELECT f.id FROM playlist_folders f JOIN sub ON f.parent_id = sub.id
  )
  SELECT COALESCE(array_agg(id), '{}') INTO v_folders FROM sub;

  -- The subtree is deleted at the end, so it must not hold anything that
  -- isn't moving with it.
  IF EXISTS (
    SELECT 1 FROM playlist_folders
    WHERE id = ANY(v_folders)
      AND (user_id <> v_uid OR (org_id IS NOT NULL AND org_id <> v_personal))
  ) OR EXISTS (
    SELECT 1 FROM playlists
    WHERE folder_id = ANY(v_folders)
      AND (user_id <> v_uid OR (org_id IS NOT NULL AND org_id <> v_personal))
  ) THEN
    RAISE EXCEPTION 'folder_has_other_space_content';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT id), '{}') INTO v_playlists
  FROM playlists
  WHERE id = ANY(v_playlist_ids) OR folder_id = ANY(v_folders);

  -- Only the caller's own personal games come along; a clip on a demo game or
  -- a game in another space keeps pointing where it does.
  SELECT COALESCE(array_agg(DISTINCT m.id), '{}') INTO v_matches
  FROM matches m
  WHERE (m.id = ANY(v_match_ids)
         OR m.id IN (SELECT pc.match_id FROM playlist_clips pc WHERE pc.playlist_id = ANY(v_playlists)))
    AND m.user_id = v_uid
    AND (m.org_id = v_personal OR m.org_id IS NULL)
    AND NOT m.is_demo;

  PERFORM 1 FROM matches WHERE id = ANY(v_matches) FOR UPDATE;
  PERFORM 1 FROM playlists WHERE id = ANY(v_playlists) FOR UPDATE;
  PERFORM 1 FROM playlist_folders WHERE id = ANY(v_folders) FOR UPDATE;

  -- 3. Classify each game: merge into the club copy, or move.
  FOR r IN
    SELECT x.id, t.club_match_id, t.mergeable, t.reason
    FROM unnest(v_matches) AS x(id)
    LEFT JOIN LATERAL _move_to_club_merge_target(v_uid, p_target_org, x.id) t ON true
  LOOP
    IF r.club_match_id IS NOT NULL AND r.mergeable THEN
      v_merge := v_merge || jsonb_build_object(r.id, r.club_match_id);
    ELSE
      v_move := v_move || r.id;
      IF r.club_match_id IS NOT NULL THEN
        v_separate := v_separate || jsonb_build_array(jsonb_build_object(
          'match_id', r.id, 'club_match_id', r.club_match_id, 'reason', r.reason));
      END IF;
    END IF;
  END LOOP;

  -- 4. Labels. The caller's assignments on the moving games (bank scope) and
  --    in the moving playlists (playlist scope) are recreated in the club
  --    against same-named club labels, created where missing. The personal
  --    vocabulary stays as it is.
  INSERT INTO labels (user_id, org_id, name, color)
  SELECT DISTINCT ON (lower(l.name)) v_uid, p_target_org, l.name, l.color
  FROM labels l
  WHERE l.id IN (
    SELECT a.label_id FROM clip_label_assignments a
    WHERE a.user_id = v_uid AND a.org_id <> p_target_org
      AND ((a.playlist_id IS NULL AND a.match_id = ANY(v_matches)) OR a.playlist_id = ANY(v_playlists))
  )
  ORDER BY lower(l.name), l.created_at
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_labels_created = ROW_COUNT;

  -- A custom clip's labels go with it (custom_clip_id): the clip itself moves
  -- in 4b, before the merges delete the personal copy it is on.
  INSERT INTO clip_label_assignments (user_id, org_id, match_id, event_id, custom_clip_id, label_id, playlist_id, assigned_at)
  SELECT a.user_id, p_target_org, COALESCE(v_merge->>a.match_id, a.match_id), a.event_id, a.custom_clip_id, tl.id,
         a.playlist_id, a.assigned_at
  FROM clip_label_assignments a
  JOIN labels sl ON sl.id = a.label_id
  JOIN labels tl ON tl.user_id = v_uid AND tl.org_id = p_target_org AND lower(tl.name) = lower(sl.name)
  WHERE a.user_id = v_uid AND a.org_id <> p_target_org
    AND ((a.playlist_id IS NULL AND a.match_id = ANY(v_matches)) OR a.playlist_id = ANY(v_playlists))
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_assignments_moved = ROW_COUNT;

  DELETE FROM clip_label_assignments a
  WHERE a.user_id = v_uid AND a.org_id <> p_target_org
    AND ((a.playlist_id IS NULL AND a.match_id = ANY(v_matches)) OR a.playlist_id = ANY(v_playlists));

  -- 4b. The coach's own clips (custom_clips) on the moving games go to the
  --     club with them, onto the club copy where the game merges (its plays
  --     are the same, so a clip's anchor play is there too). Before the
  --     merges below: deleting the personal copy would cascade them away.
  UPDATE custom_clips c
  SET org_id   = p_target_org,
      match_id = COALESCE(v_merge->>c.match_id, c.match_id)
  WHERE c.user_id = v_uid AND c.match_id = ANY(v_matches)
    AND c.org_id IS DISTINCT FROM p_target_org;
  GET DIAGNOSTICS v_custom_clips_moved = ROW_COUNT;

  -- 5. Folders: recreate every needed path in the club, top-down, reusing a
  --    same-named folder under the same club parent. Needed = the moving
  --    subtrees, the moving playlists' folders and all their ancestors.
  WITH RECURSIVE need AS (
    SELECT f.id, f.parent_id FROM playlist_folders f
    WHERE f.id = ANY(v_folders)
       OR f.id IN (SELECT folder_id FROM playlists WHERE id = ANY(v_playlists) AND folder_id IS NOT NULL)
    UNION
    SELECT p.id, p.parent_id FROM playlist_folders p JOIN need n ON p.id = n.parent_id
  )
  SELECT COALESCE(array_agg(id), '{}') INTO v_need FROM need;

  LOOP
    v_progress := false;
    FOR r IN
      SELECT f.id, f.name, f.parent_id, f.sort_order
      FROM playlist_folders f
      WHERE f.id = ANY(v_need)
        AND NOT (v_fmap ? f.id::text)
        AND (f.parent_id IS NULL OR v_fmap ? f.parent_id::text)
      ORDER BY f.sort_order, f.created_at
    LOOP
      v_parent := (v_fmap->>r.parent_id::text)::uuid;
      SELECT id INTO v_club_folder
      FROM playlist_folders
      WHERE user_id = v_uid
        AND org_id = p_target_org
        AND parent_id IS NOT DISTINCT FROM v_parent
        AND lower(btrim(name)) = lower(btrim(r.name))
      ORDER BY created_at
      LIMIT 1;
      IF v_club_folder IS NULL THEN
        INSERT INTO playlist_folders (user_id, org_id, name, sort_order, parent_id)
        VALUES (v_uid, p_target_org, r.name, r.sort_order, v_parent)
        RETURNING id INTO v_club_folder;
        v_folders_created := v_folders_created + 1;
      ELSE
        v_folders_reused := v_folders_reused + 1;
      END IF;
      v_fmap := v_fmap || jsonb_build_object(r.id::text, v_club_folder);
      v_progress := true;
    END LOOP;
    EXIT WHEN NOT v_progress;
  END LOOP;

  -- 6. Playlists. A folder that couldn't be mirrored (its parent sits in
  --    another space) leaves the playlist unfiled rather than failing.
  --    Personal playlists can't be shared, so clearing team_id and the share
  --    rows only catches rows from before that rule.
  UPDATE playlists p
  SET org_id    = p_target_org,
      folder_id = CASE WHEN p.folder_id IS NULL THEN NULL ELSE (v_fmap->>p.folder_id::text)::uuid END,
      team_id   = NULL
  WHERE p.id = ANY(v_playlists);

  DELETE FROM playlist_shares WHERE playlist_id = ANY(v_playlists);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_shares_removed := v_n;
  DELETE FROM playlist_user_shares WHERE playlist_id = ANY(v_playlists);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_shares_removed := v_shares_removed + v_n;

  -- 7. Merges. Every clip on the personal copy moves to the club copy, in
  --    any playlist, including personal ones that stay behind: deleting the
  --    personal copy would otherwise cascade them away. r2_url stays as it
  --    is; those clip files are keyed by the old id and still exist.
  FOR r IN SELECT key AS m, value #>> '{}' AS c FROM jsonb_each(v_merge)
  LOOP
    -- A playlist holding the same play from both copies keeps the club row.
    DELETE FROM playlist_clips pc
    WHERE pc.match_id = r.m
      AND EXISTS (
        SELECT 1 FROM playlist_clips o
        WHERE o.playlist_id = pc.playlist_id AND o.match_id = r.c AND o.event_id = pc.event_id
      );

    UPDATE playlist_clips SET match_id = r.c WHERE match_id = r.m;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_clips_repointed := v_clips_repointed + v_n;

    -- Stats cards name their game in the spec.
    UPDATE playlist_clips
    SET card = jsonb_set(card, '{game,matchId}', to_jsonb(r.c))
    WHERE item_type = 'text' AND card #>> '{game,matchId}' = r.m;

    -- So does a report draft's section, in its stats snapshot
    -- (lib/report-draft.ts): every draft that names the game, whether its
    -- playlist moves or stays behind.
    UPDATE scouting_report_drafts d
    SET content = jsonb_set(d.content, '{sections}', (
          SELECT COALESCE(jsonb_agg(
                   CASE WHEN t.s #>> '{stats,game,matchId}' = r.m
                        THEN jsonb_set(t.s, '{stats,game,matchId}', to_jsonb(r.c))
                        ELSE t.s
                   END ORDER BY t.i), '[]'::jsonb)
          FROM jsonb_array_elements(d.content->'sections') WITH ORDINALITY AS t(s, i)))
    WHERE EXISTS (
      SELECT 1 FROM jsonb_array_elements(d.content->'sections') s
      WHERE s #>> '{stats,game,matchId}' = r.m
    );

    -- A draft's placements are keyed by clip, "<match_id>:<event_id>": the
    -- personal copy's keys take the club copy's id. Where the draft already
    -- places the club copy's clip, that placement wins (the right operand
    -- of || does).
    UPDATE scouting_report_drafts d
    SET content = jsonb_set(d.content, '{placements}',
          COALESCE((SELECT jsonb_object_agg(r.c || substr(e.key, length(r.m) + 1), e.value)
                    FROM jsonb_each(d.content->'placements') e
                    WHERE left(e.key, length(r.m) + 1) = r.m || ':'), '{}'::jsonb)
          || COALESCE((SELECT jsonb_object_agg(e.key, e.value)
                       FROM jsonb_each(d.content->'placements') e
                       WHERE left(e.key, length(r.m) + 1) <> r.m || ':'), '{}'::jsonb))
    WHERE EXISTS (
      SELECT 1 FROM jsonb_object_keys(d.content->'placements') k
      WHERE left(k, length(r.m) + 1) = r.m || ':'
    );

    UPDATE clip_views v SET match_id = r.c
    WHERE v.match_id = r.m
      AND NOT EXISTS (
        SELECT 1 FROM clip_views o
        WHERE o.user_id = v.user_id AND o.playlist_id = v.playlist_id
          AND o.match_id = r.c AND o.event_id = v.event_id
      );

    -- Assignments left on the personal copy belong to personal playlists
    -- that stay behind; they keep their space and label.
    UPDATE clip_label_assignments a SET match_id = r.c
    WHERE a.match_id = r.m
      AND NOT EXISTS (
        SELECT 1 FROM clip_label_assignments o
        WHERE o.user_id = a.user_id AND o.org_id = a.org_id AND o.match_id = r.c
          AND o.event_id = a.event_id AND o.label_id = a.label_id
          AND o.playlist_id IS NOT DISTINCT FROM a.playlist_id
      );

    -- The club copy keeps its video and sync; it takes the personal copy's
    -- where it has none (a club copy without video, or the same file unsynced).
    UPDATE matches c
    SET video_url  = COALESCE(c.video_url, pm.video_url),
        sync_point = CASE
                       WHEN c.video_url IS NULL AND pm.video_url IS NOT NULL THEN COALESCE(pm.sync_point, c.sync_point)
                       WHEN c.video_url = pm.video_url THEN COALESCE(c.sync_point, pm.sync_point)
                       ELSE c.sync_point
                     END
    FROM matches pm
    WHERE c.id = r.c AND pm.id = r.m
      AND (c.video_url IS NULL OR c.sync_point IS NULL);

    IF EXISTS (SELECT 1 FROM playlist_clips WHERE match_id = r.m)
       OR EXISTS (SELECT 1 FROM custom_clips WHERE match_id = r.m) THEN
      RAISE EXCEPTION 'merge_incomplete';
    END IF;

    DELETE FROM matches WHERE id = r.m;
  END LOOP;

  -- 8. Games. Only INSERT triggers guard imports and licences, so none fire.
  UPDATE matches SET org_id = p_target_org WHERE id = ANY(v_move);

  -- 9. The moved personal folders, now empty of playlists.
  DELETE FROM playlist_folders WHERE id = ANY(v_folders);

  v_counts := jsonb_build_object(
    'games_moved', cardinality(v_move),
    'games_merged', (SELECT count(*) FROM jsonb_object_keys(v_merge)),
    'games_kept_separate', jsonb_array_length(v_separate),
    'playlists_moved', cardinality(v_playlists),
    'folders_created', v_folders_created,
    'folders_reused', v_folders_reused,
    'folders_removed', cardinality(v_folders),
    'labels_created', v_labels_created,
    'label_assignments_moved', v_assignments_moved,
    'clips_repointed', v_clips_repointed,
    'custom_clips_moved', v_custom_clips_moved,
    'shares_removed', v_shares_removed);

  INSERT INTO space_moves (user_id, from_org_id, to_org_id, match_ids, merged, playlist_ids, removed_folder_ids, counts)
  VALUES (v_uid, v_personal, p_target_org, v_matches, v_merge, v_playlists, v_folders, v_counts)
  RETURNING id INTO v_move_id;

  RETURN v_counts || jsonb_build_object(
    'move_id', v_move_id,
    'merged', (SELECT COALESCE(jsonb_agg(jsonb_build_object('from', key, 'to', value #>> '{}')), '[]'::jsonb)
               FROM jsonb_each(v_merge)),
    'separate', v_separate);
END;
$$;


REVOKE ALL ON FUNCTION move_to_club(uuid, text[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION move_to_club(uuid, text[], uuid[], uuid[]) TO authenticated;
