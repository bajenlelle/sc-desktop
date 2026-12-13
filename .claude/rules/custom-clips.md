---
paths:
  - "**/packages/shared/lib/custom-clip*"
  - "**/packages/shared/lib/possession.ts"
  - "**/packages/shared/lib/clip-composer.ts"
  - "**/packages/shared/lib/clip-ref.ts"
  - "**/packages/shared/lib/clip-key.ts"
  - "**/packages/shared/lib/__tests__/custom-clip*"
  - "**/packages/shared/lib/__tests__/possession.test.ts"
  - "**/packages/shared/lib/__tests__/clip-composer.test.ts"
  - "**/components/game/clip-composer.tsx"
  - "**/components/game/use-custom-clips.ts"
  - "**/components/game/game-custom-row.tsx"
  - "**/src/lib/custom-clip-rows.ts"
  - "**/src/lib/custom-clips-db.ts"
  - "**/supabase/migrations/*custom_clips*"
  - "**/supabase/tests/custom_clips.sh"
  - "**/headless/specs/C-custom-clips*"
---

# Custom clips

Loaded because you touched a custom clip file. How it works is `docs/custom-clips.md`:
read the section you need.

## The model
- A coach's own stretch of a game (`custom_clips`, `packages/shared/lib/custom-clip.ts`, DB in
  `custom-clips-db.ts`): video seconds, an anchor play, an optional name and Who. Personal per
  space, as labels are; others read one only through a playlist that holds it (RLS).
- In a playlist: `playlist_clips.item_type 'custom'`, `event_id NULL`, `custom_clip_id` = the clip,
  `item_id` = its id as text (`PlaylistCustomItem`).

## Invariants and gotchas
- **Never a fake or negative event id** for a custom clip. Released desktops (≤ 2.2.1) drop a row
  without `event_id` in `rowToPlaylist`, but a row whose play can't be found is deleted on the next
  reorder; and every key check takes digits only for a play.
- **Keys**: list/draft key `<match>:c:<uuid>` (`clip-key.ts`); a row by `ClipRef`
  (`clip-ref.ts`), never by an event id alone; watched `<playlist>:c:<uuid>`
  (`customClipViewKey`); file `clips/<match>/c-<uuid>_s<start>_e<end>.mp4` (`customClipShipKey`).
  A new file key shape needs presign-upload's `CLIP_KEY` and the SQL regex in
  `20261217100000` (media_deletions, `_queue_media_deletion`, `publish_scouting_report`) together.
- **Place a clip through `customClipWindow`** (or `customItemWindow` for a playlist row), never from
  `start`/`end` raw. A proposal follows the game's sync by its anchor; a clip with `edges_set` (moved
  edges, I/O, a recording, Edit, a highlight cut) never moves; a play's own place (`playTimes`)
  never moves any clip (`anchorBaseTime`). Set `edgesSet` whenever the coach sets an edge by hand.
  An edit compares its range with that window, never the raw one (`customClipEdit`); an Undo writes
  the stored clip back whole (`customClipRestore`). A re-cut writes its file by compare-and-swap
  (`replaceCustomItemR2Url`).
- **The anchor is the key play** when `anchor_is_key` (`keyPlayIn`, `keyPlayId`): titles read it
  through `customClipTitle` / `customWatchTitle`, never a stored kind; it dates the clip (period,
  clock, score) everywhere. Players read that one play through `current_user_visible_clip_keys`
  (`20261219100000`); keep it there.
- **A clip is listed where it ends**: after its plays (`gameRows` by end, `withClipsByAnchor` after
  the key play's moment). Count it apart from plays ("464 plays · 1 clip").
- A shipped file is current while each end is within **0.051 s** of the row's window now (the key
  keeps a tenth); a range or trim change lets the file go and re-sends shared playlists.
- **Reads that players' apps share** (`listCustomClipsByIds`, `buildWatchItems`,
  `current_user_visible_*`) must keep working for recipients; labels are never shown to players.
- Restrictive policies keep someone else's clip out of a playlist row or a label: keep them when
  touching `playlist_clips` or `clip_label_assignments` policies. Watched marks live in
  `custom_clip_views`, never `clip_views` (released players upsert its primary key).
- **Nothing per frame in React** in the composer: the strip's playhead and a recording's end are
  set on the elements from the video's clock; a dragged edge reaches the view at most once a frame
  (`pushRange`). The game list's rows are memoised: hand them stable props (`useStableCallback`),
  or every row redraws on every update (`docs/game-view.md`, the list).
- Reports, layouts and exports take the clips read (`customClips`) as an argument; without it
  custom rows silently drop out. A report's games must carry their plays, or a clip has no clock.
- `customClipsEnabled()` gates making clips only; it is **off in release builds** until the
  release order is done (migrations + presign-upload to prod → web from main, mobile OTA →
  desktop). Headless specs turn it on with `__headlessCustomClips`.
- Profixio feeds have no rebounds or turnovers: `possessionAround` gives a fixed 20 s clip.
- `move_to_club` moves clips before merges delete the personal game copy (cascade).

## Checking it
- `npm test` in `packages/shared` (custom-clips, possession, clip-composer, custom-clip-views,
  watch-queue, sync-follow, report-custom-clips, highlight-from-playlist).
- Headless `C-custom-clips*.spec.ts` in `apps/desktop`.
- SQL probes `supabase/tests/custom_clips.sh`, `scouting_reports.sh`, `move_to_club.sh` against
  staging (rolled back).

## Where to read more (`docs/custom-clips.md`)
Model, anchor, RLS → "What a clip is" · item_type, keys, file key → "Playlist rows" ·
The possession rule → "The stretch a clip starts as" · Composer → "Making one" ·
Editor, export, resync → "In the playlist editor" · Add clips, Teams → "Add clips and Teams
Plays" · Players → "Players: web and mobile" · Reports → "Scouting reports" · Highlights →
"Highlights" · Flag and rollout → "The release flag" · Gaps → "Known gaps".
