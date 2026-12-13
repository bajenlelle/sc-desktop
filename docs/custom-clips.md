# Custom clips: a coach's own clips

Until custom clips every clip in the app was a play: a row of the league's
play-by-play with its pre- and post-roll. A coach who wanted a whole
possession, a press break or a defensive stand that no single play names had
to trim a play's clip until it covered it. A **custom clip** is the coach's own
stretch of a game, from any second to any second of its video, made in the game
view and used wherever a play's clip is used: playlists, Add clips, Teams
Plays, the players' apps, scouting reports and highlights.

Built in nine steps on `feat/custom-clips` (the code's comments cite them):
1 the possession around a play (`possession.ts`), 2 the schema and the shared
model, 3 the game view's composer, 4 playlists, 5 Add clips and Teams Plays,
6 the players' side, 7 scouting reports, 8 highlights, 9 this doc.

## What a clip is (`packages/shared/lib/custom-clip.ts`)

- **The coach's own, per space**, as labels are: `custom_clips.user_id` and
  `org_id`, on a game of theirs (`match_id`). Nobody else lists them; others see
  one only inside a playlist shared with them (or a report it is published in).
- **A range in the video's seconds** (`start_s`, `end_s`, numeric(9,3)): at
  least a second (`CUSTOM_CLIP_MIN_SECONDS`), at most ten minutes
  (`CUSTOM_CLIP_MAX_SECONDS`, the table's check), never before 0.
- **An optional name** (1–120 characters) and **Who**: the people in it,
  `players` jsonb, at most 15 (`CustomClipPerson`: `teamNumber`, `playerId`,
  `pno`, `name`, and `source: "profixio"` for a Profixio player, whose ids share
  Genius's numbers). `personKeyOf` keys a person as the plays key their player
  (`px:<id>` for Profixio), so a clip's Who filters, places and counts as a
  play's player does.
- **Labels** are the space's labels, on `clip_label_assignments.custom_clip_id`
  beside `event_id` (exactly one of the two; `cla_clip_check`). One kind of label,
  shown to the coach only, never to players.

### When the sync changes: the anchor and edges set by hand

A clip is saved in video seconds, but the coach's sync can change after it is
made (a Fix sync, a new tip-off, a quarter's own sync). The footage never moves
when the sync is corrected; only where the plays are placed on it does. So:

- Each clip keeps an **anchor**: `anchor_event_id`, its **key play** when it was
  saved (below), else, with no play inside it, the play nearest its middle; and
  `anchor_at`, that play's second then **under the game's sync**, not counting a
  place of the play's own (`anchorBaseTime`; `anchorFor`, rounded to the
  millisecond as stored; both null or both set, `custom_clips_anchor_check`).
- **A proposal saved as it was follows the sync** (`customClipWindow`): it was
  made from the plays, so a corrected tip-off or quarter sync moves it by as much
  as its anchor moved. With no anchor, no sync, or an anchor that can't be placed
  now, it stays where it was saved.
- **Edges set by hand stay put** (`edges_set`, 20261219100000): an edge the coach
  moved, I and O, a recording, a range changed in Edit, a cut in the highlight
  editor were set against the footage, and a sync change doesn't move them.
- **A single play's own place ("Only this play") never moves a clip**: the anchor
  is measured without it. Fixing the basket a clip ends on leaves the clip where
  it is.
- A change of range in the composer takes a new anchor (`anchorFor` again);
  a name or Who change keeps it.
- Gap: a hand-set clip doesn't follow when the game's video is swapped for a
  different cut of the game (relink, a cloud copy with another start). The coach
  sets it again.
- The highlight editor's own cuts follow `rebaseProject` (the anchor's place now,
  own places included); the clip a cut saves keeps its edges.

### Its key play: what it is called without a name

A clip the coach hasn't named is called by the play it is about, as that play's
own row is ("3PT made" in the desktop, "Trea i" for a Swedish player). The **key
play** is the play inside the clip that ranks first (`keyPlayIn` /
`keyPlayAmong`): a field goal made, a free throw made (so an and-one is named by
its basket), a miss, a turnover, a steal or block, a foul, a rebound, anything
else; the latest of equals. So a whole possession is named by how it ended.

- **From the coach's side**: with a "Your team" in the space (`teamSideIn`), a
  moment the coach's team made is named by their half of it: their steal (not
  the other side's turnover), their block (not the miss), the foul they drew.
  Its player is theirs.
- `anchor_is_key` says the anchor is the key play (`keyPlayId`); a clip with no
  play inside it has none.
- **Titles**: its name, else (the coach's lists only) its labels, else its key
  play's kind, else "Clip" (`customClipTitle`, `customWatchTitle`). Labels go
  before the key play because they are what the coach said about it; the key play
  is a guess. The kind is read off the play in the reader's language each time.
- **Dated as a play is**: its key play's period and clock, else where it ends, in
  every list, the players' rows and the report (`buildWatchItems`' `at`,
  `customClipWords`, `ownClipWords`). Players' rows and cards show the score its
  key play left, as a play's do (the phone's play rows show none, so neither does
  its custom row).
- **Who starts as the key play's player** (`draftWho`): until the coach touches
  Who (`ClipDraft.whoSet`), it follows the key play as the edges move, shown
  quieter in the composer ("Suggested from the play"); Save keeps it. A clip that
  runs over more than one possession (a play in it lies outside the stretch
  around its key play, `spansPossessions`; an I/O recording, say) suggests
  nobody: Who starts empty and the coach adds whoever it's about. Clicking a
  suggested player takes them out, so a clip can be saved with nobody in Who. A cut saved
  from the highlight editor gets the same. Editing a saved clip keeps its people.
  A suggestion that was saved can't be told from a choice later; the side rule
  above keeps it the coach's player.
- **Players read the key play**: `current_user_visible_clip_keys` counts the key
  play of each custom clip in a playlist they can read (only when `anchor_is_key`),
  one play per clip and nothing else of the game. The apps read the custom clips'
  games with the plays (`collectReferencedCustomGames`) and read a game again,
  once, when a key play is missing from a cached read (`customClipKeyPlays`,
  `holdsPlays`).
- Sharing a playlist with unnamed clips says what players will see for them
  ("players see \"3PT made\"") in the share dialog.

### Where a clip is listed: where it ends

A clip is listed **after the plays it holds**, where it ends, in every list of
plays: the game view (`gameRows`, `timeCustomClips` by end), Add clips and Teams
Plays (`withClipsByAnchor`: after its key play and the plays logged at the same
moment, an assist after its basket). A possession clipped from before two plays
that ends after them sits after both, and its clock (its key play's) reads in
order with theirs. Its row has a play's columns: its key play's team, scissors
where a play has its dot (`OwnClipMark`, in the dot's width so the text lines up),
what it is called, who is in it, then its length where a play's row has nothing.
Never the key play's colour: a clip the coach renamed would wear a kind of play
it isn't called. The count line counts it apart: "464 plays · 1 clip".

### Its row in a playlist

- `customItemWindow(item, clip, events, sync)`: what a playlist row plays, the
  clip where it is now with the row's own trim. The row's `preRollOffset` and
  `postRollOffset` widen it when positive and narrow it when negative, as a
  play's do, never under a second.
- `customItemOffsets` is the inverse: the offsets that make the row play a given
  window (the editor's trimmer writes them).

### The database (`supabase/migrations/20261215100000_custom_clips.sql`, `packages/shared/lib/custom-clips-db.ts`)

- **RLS.** `custom_clips_own`: the coach reads and writes their own, and inserts
  only on a game they own (`current_user_owned_match_ids`). `custom_clips_read`:
  anyone reads a clip that is in a playlist they can read
  (`current_user_visible_custom_clip_ids()`). Anon reads nothing.
- **Restrictive policies** on `playlist_clips` (insert, update) and
  `clip_label_assignments` (insert) take a `custom_clip_id` only of the caller's
  own clips: a foreign key is checked past RLS, so without them a coach could
  put another coach's clip, by its id, in a playlist and read it through it.
- **Watched marks** have their own table, `custom_clip_views`
  (`user_id, playlist_id, custom_clip_id`): the released players upsert
  `clip_views` on its primary key, which has to stay as it is.
- **Deleting a clip** deletes its playlist rows, labels and watched marks
  (`ON DELETE CASCADE`), in every playlist, shared ones too.
- **`move_to_club`** moves the clips of the moving games to the club, onto the
  club's copy where a game merges (step 4b, before the merge deletes the personal
  copy, which would cascade them away), with their labels; `custom_clips_moved`
  in the counts, and `merge_incomplete` if a clip is left on a merged game.
- `custom-clips-db.ts`: `listCustomClips(orgId, matchIds)` (the coach's own, by
  start), `listCustomClipsByIds` (as RLS allows: a player's watch list, a
  playlist's rows; 100 ids a request), `createCustomClip` (the caller sets the
  id, `crypto.randomUUID()`, so an Undo can name it before the server answers),
  `updateCustomClip`, `deleteCustomClip`. A range the table refuses throws
  `invalid_range` before the request. Reads return empty on a database without
  the table (`PGRST205`, `42P01`).

## Playlist rows (`playlist_clips.item_type 'custom'`)

A playlist holds a custom clip as a row of `item_type 'custom'`: `match_id` set,
`event_id NULL`, `custom_clip_id` the clip, and `item_id` the same id as text
(`playlist_clips_custom_check` holds exactly that shape). The reorder
(`reorder_playlist_items`) finds it by `item_id`, as it finds a text card.
In the shared types it is `PlaylistCustomItem` (`type: "custom"`, `clipId`, no
text-card fields, so code that reads anything not a play as a card stops
compiling); `rowToPlaylist`, `itemsDiff`, `pasteItems`, `writePlaylistItems`,
`appendClips` and `addCustomClips` have their custom branch.

**Never a fake or negative event id.** A custom clip is no play, and must not
look like one to a released app:

- Every released app (desktop 2.2.1 and earlier, web, mobile) reads a row
  through its clip branch in `rowToPlaylist`, which drops a row without an
  `event_id`. So 2.2.1 never shows, reorders or deletes a `custom` row.
- A row with an event id whose play can't be found is treated otherwise: the
  editor hides it and its next reorder **deletes** it. A fake id would have
  lost the coach's clips the first time they reordered in an older desktop.
- Every key check (the ship key, presign-upload, the report's SQL) takes digits
  only for a play's id.

This build's editor also keeps rows it doesn't show where they are on an edit.

### Keys

- **In lists and drafts**: a play is `<match>:<event>`, a custom clip
  `<match>:c:<uuid>` (`customClipKey`, `parseClipKey`, `isCustomClipKey` in
  `clip-key.ts`, which imports nothing so any module can key a clip). Labels,
  collecting, selections, report placements and orders all use it.
- **What a row is**: `ClipRef` (`clip-ref.ts`), `{kind: "play", matchId,
  eventId}` or `{kind: "custom", matchId, clipId}`. Every write to one row goes
  by it (`refOf`, `refKey`, `findItem`, `sameRef`), never by an event id alone.
- **Watched marks**: `<playlist>:c:<clip id>` (`customClipViewKey` in
  `clip-views-db.ts`) beside a play's `clipViewKey`.
- **The shipped file** (R2): `clips/<match>/c-<uuid>_s<start>_e<end>.mp4`
  (`customClipShipKey` in `clip-timing.ts`), the window it was cut with in video
  seconds, to a tenth. There is no play to count a pre/post from, so the range
  is the key: a changed range or a resync makes a new key, as for a play.
  `shippedCustomWindow` reads the window back. A file counts as current when
  each end is within 0.051 s of where the row plays now (the key keeps a tenth,
  plus a hair for floating point), so a time ending in `.x5` doesn't re-cut on
  every send.

### Where the file key is accepted

- **presign-upload** (`supabase/functions/presign-upload`, `CLIP_KEY`): takes
  both shapes since step 2. Deployed on its own, not with a migration.
- **`20261217100000_custom_clips_reports.sql`**: `media_deletions`' storage-key
  check, `_queue_media_deletion` (which ignores anything else) and
  `publish_scouting_report`'s clip-key check all take the custom key beside a
  play's, as one regex. Released apps publish play keys only, which still pass.
- **`20261216100000_custom_clips_players.sql`**: `current_user_visible_match_ids()`
  now also includes the games of the custom rows in the playlists the caller can
  read. A player with only custom clips of a game reads that game (its name, sync
  and marks, which the row needs to say where the clip is), never its plays,
  which stay behind `current_user_visible_clip_keys` as before.

## The stretch a clip starts as (`packages/shared/lib/possession.ts`)

A coach saves what a team did with the ball until the whistle, not a possession
as the box score counts it. `possessionAround(timeline, at)` gives that stretch
around a play (`{play}`) or a second (`{time}`), inside its period:

- **With the clock's whistles** (`GameMarks.whistles`, a Genius game's clock
  stops and starts, placed with `placeWhistles`): from the last thing that
  started play before the second (the clock starting again,
  `CLOCK_START_LEAD_SECONDS` = 3 s earlier for the inbound, never before its
  whistle) to the first thing that stopped it after (the clock stopping, to the
  second). A ball that changes hands while the clock runs (a basket outside the
  last two minutes, a turnover, a defensive rebound) does both. A clock that runs
  under `LIVE_MIN_SECONDS` (2 s) between two whistles is part of the stop. A
  second during a stop means the stretch before it.
- **Without them, from the plays**: a stretch ends at a made field goal, a foul,
  a turnover, a defensive rebound, a timeout or the period's end
  (`POSSESSION_TAIL_SECONDS` = 2 s after it) and starts where play starts again
  (`POSSESSION_LEAD_SECONDS` = 1 s before; after free throws at the trip's last
  one; after a timeout when the clock starts). An offensive rebound keeps it
  going.
- **A fixed length** (`kind: "fixed"`) when the feed can't say:
  `FIXED_CLIP_SECONDS` (20 s) ending `FIXED_CLIP_TAIL_SECONDS` (3 s) after the
  play, or ending at the playhead. That is every **Profixio** game, whose
  protocol records no rebounds or turnovers (`feedSplitsPossessions`), and any
  stretch outside the bounds: under 3 s, over 48 s on the game clock
  (`POSSESSION_MAX_CLOCK_SECONDS`, two shot clocks), over 240 s of video, or
  over 60 s for a feed with no clock.
- `clipAnchor(play, playhead)`: what a press of Clip means. The play on screen
  while the playhead hasn't passed it by more than the tail (a row just clicked
  is in its pre-roll; a basket just scored), else the playhead itself, so a
  coach well past a basket gets the inbound after it, not the stretch the basket
  ended.

Measured on Alvik–Fryshuset (staging copy): 463 plays, 210 stretches, median
15 s, longest 29 s, none fixed.

## Making one: the game view's composer

`apps/desktop/src/components/game/clip-composer.tsx` (the bar and the strip),
`game-watch-view.tsx` (the host, "The clip composer"), `use-custom-clips.ts` (the
game's clips), `game-custom-row.tsx` (a clip's row), and the pure
`packages/shared/lib/clip-composer.ts`.

Only behind the flag (below), with a space, footage on screen and a synced game
(the timeline's axis in video seconds): a clip is made from the footage and
kept in its seconds. Not while the sync is being checked.

**Opening it.** Each opens the composer with the footage playing from the
clip's start, looping over it:
- **C**, or the Now bar's **Clip** button: the whole possession around the play
  on screen or the playhead (`clipAnchor`, `possessionAround`; "Whole
  possession", or "New clip" for a fixed one).
- **Clip whole possession** in a play's row menu (right-click): the stretch
  around that play.
- **I**: a **recording**. The start goes at the playhead and the footage plays
  on; the end follows it (no loop) past the stretch of play and past the plays,
  until **O** puts it at the playhead. A handle taking the end, the mode menu or
  Save end it too; Save while recording ends the clip at the playhead. Ten
  minutes is the most a clip runs (the table's check): there it stops and says
  so. The bar says "● Recording O". I with the composer open starts a recording
  from the playhead the same way.
- **O**: the stretch around the playhead, ending at the playhead (`setEdgeAt`).
- **X**: the play on screen's own clip, its pre-roll to 3 s after it ("Around
  the play").
- **E** on a saved clip on screen, or its row's **Edit clip…** ("Edit clip").
- The editor's **New clip from game…** (`?clip=1`, below).

**The bar** takes the Now bar's place. First what the clip will be called: its
name, typed in place, with what it is called until then as the placeholder (its
labels, else its key play's kind). Then how it was proposed as a menu ("Whole
possession", "Around the play", "Add the possession before" [, "Add the
possession after" ]), then where it runs in the game's
clock ("Q2 4:52 → 4:09 · 31 s", `clipRangeWords`; the period at each end when it
crosses one; the period and length where the feed keeps no clock), its labels
(Label, G, and the label keys ⌥1–⌥9), **Who** (optional: the players in the
clip's own plays first, then everyone the plays name by team; a click puts
someone in or out and the picker stays open; the key play's player is shown
quieter until the coach chooses), Cancel (an ✕ before Save and add loses its
words), **Save and add** (A, to the
playlist the game's adds go to) and **Save** (Return). While it is open the list
tints the plays inside the clip, the map of what it holds. The clock at a second
comes from the whistles where the game has them, else from the plays around it
(`clockAt`, `gameClockAt`).

**The strip** takes the timeline's place: the clip with its own length of
footage again on each side, 10 s to a minute (`composerWindow`), so it takes
about a third of the strip; the strip moves only when an edge leaves it or comes
near its end (`composerWindowStale`), gliding there on a critically damped spring
(Reduce Motion: at once), and a handle pulled past the strip's end runs the strip
along with it, faster the further out, easing to a stop at the video's start or
end. The footage's frames (a cloud game's too, read from its signed copy) along the
top, the plays as dots under them, the clip as the bright stretch between two
handles. A handle follows the pointer 1:1 and the footage shows the frame under
it; it snaps to a play within 7 px (`snapTo`; Option held lets go of them); the
arrow keys move a focused handle a second (Shift: five). An edge stops at the
shortest and longest a clip may be, never pushing the other (`moveEdge`). I or O
past the other edge move the clip whole, its length kept, instead of turning it
inside out. A press elsewhere takes the playhead there. Let go while playing, a
start plays from itself and an end from 3 s before it.

While a clip is **recorded** the strip keeps room ahead of the end for it to run
into (`recordingWindow`: the end about three fifths along, at least 30 s ahead),
so it moves seldom, and reads no new frames while the recording plays (that is
ffmpeg decoding the same video beside the player): they come when it pauses or
stops.

**What is drawn every frame, and what isn't** (measured 2026-12-12: a dragged
edge cost ~280 ms a pointer move in `tauri dev` before this). The strip's
playhead, and while recording the clip's end at the playhead, are set on the
elements from the video's clock in a frame loop, never as React state. A
dragged edge is drawn from the strip's own state at once; the clip in the view
around it hears of it at most once a frame (`pushRange`), and the list's tint of
the plays inside follows it deferred (`useDeferredValue`). A recording's clip
moves a second at a time (`RECORDING_STEP_SECONDS`) and catches up when the
footage pauses, a handle takes the end, or it is saved.

**Keys while composing**: Return saves, A saves and adds, Escape or ⌥X cancels
(with "Clip discarded · Undo" when the coach had moved an edge, named, labelled
or said who), I starts a recording from the playhead and O ends it there, [ and ]
take in the possession before or after, G and the label keys label it; the keys that
move the footage work as ever, and the ones that would leave the clip (another
play, a quarter, a marker) rest.

**Saved.** A new clip shows at once and is written behind it (`useCustomClips`'
`create`, the anchor from `anchorFor`, the labels once the row is there); a
failed write takes it back with "Couldn't save the clip". "Clip saved" has an
Undo (`unsave`: deleted at once, nothing holds it yet). A change says "Clip
updated" with Undo. A change's range is new only when it differs from where the
clip is shown under today's sync (`customClipEdit`): a new name or Who on a clip
that followed the sync leaves it following, its files where they are. Its Undo
puts the clip back exactly as it was stored (`customClipRestore`: range, anchor,
`edges_set`, name, Who), and sends its files again when the range comes back.
Every save, change and delete shares one toast (`CUSTOM_CLIP_TOAST`), so only
the latest Undo is on offer.

**In the list.** Saved clips are rows of their own among the plays, where each
ends (see "Where a clip is listed"; `gameRows` with `customs`, `timeCustomClips`):
its key play's clock and team, scissors, what it is called, who is in it, its labels,
its length, Label and the playlist slot. A row plays its clip, and ⌘ or Shift pick it
into the selection like a play. Its menu has the collect items, **Edit clip…**
and **Delete clip**. While a clip plays it has its own Now bar
(`CustomClipNowBar`: Edit E, Label G, Add A). The Filter's **Kind is Your clips**
lists the coach's clips alone ("None yet: press C to clip a stretch"); the other
filters apply where a clip can pass them (quarters, players in Who, labels:
`customClipMatches`).

**Delete** (⌫ or Delete on the clip on screen, or the menu) hides it at once with
"Clip deleted" and Undo; the delete is written once the Undo has had its time
(`DELETE_GRACE_MS`, 6 s) or when the game is left, so Undo puts back its playlist
rows and labels, which the database would have deleted with it. The toast says
how many playlists it is taken out of.

**A changed range** is set by hand from then on (`edges_set`), and its toast says
which shared playlists it is sent again to. It lets go of every shared file cut from the old stretch
(`clearShippedCustomClip`, `r2_url` cleared on the coach's playlists) and sends
those playlists again (`useCollect().resendCustomClip`), cut from the new one. A
send of the old stretch still running is followed by this one, which sees the
file no longer matches and cuts again.

**Collecting** takes custom clips as it takes plays (`Collectable`, keyed
`<match>:c:<id>`): A, the row's +, Add to another playlist or a report, and the
shared playlist's background send.

## In the playlist editor (`apps/desktop/src/pages/playlists.tsx`)

A custom row is a row like a play's: its key play's clock (else the clock where
it ends, `gameClockAt` through the whistles), scissors, what it is called, who is
in it and its length. **Trim here…** trims this
playlist's row only (its offsets); **Edit clip…** opens its game with the
composer on the clip (`?edit=<id>`), where a change reaches every playlist and
report that holds it. The clips are read by id as the playlist opens
(`listCustomClipsByIds`), and the list waits for them as it waits for the plays.
It **needs a video, never a sync**: without a sync it plays where it was saved.

- **Playing and editing go by `ClipRef`**: the clip on screen is a play's or a
  custom clip's, and `updateItem` sends a change to `updateClip` or
  `updateCustomItem`. Note, drawings, slow motion, crop and pans, labels, Trim and
  Reset trim ("Back to the clip as it was saved") work as on a play. Fix sync
  stays a play's.
- **Trim** (`components/editor/clip-trimmer.tsx`): no play to keep inside a custom
  clip (`eventTime` null); its offsets come from its own ends (`customItemOffsets`).
  A **play's** Trim offers **Whole possession** ("From where play started to the
  whistle"): the play's clip widened to `possessionAround`, offered only where the
  game is synced and the feed can say (`kind: "possession"`).
- **Export** (`lib/export.ts`): a `range` segment of the row's window
  (`customItemWindow`), cut as a play's clip is, with its note burned in.
- **Sending to players** (`lib/clip-and-ship.ts`, `lib/ship-clips.ts`): cut by
  its window under the `c-<id>_s…_e….mp4` key and saved on the row by clip id.
  A trim that changes the row's length lets go of its file and, in a shared
  playlist, sends it again (`commitCustomOffsets`).
- **A resync** (`followCustomClipsSync` in `packages/shared/lib/sync-follow.ts`,
  `recutCustomClips` in `lib/sync-change.ts`): each of the coach's custom rows of
  the game moves its pans by as much as the clip moved, and each shared row whose
  file no longer shows where the clip is (beyond 0.051 s) is cut again, or hidden
  (no file, so Upload missing clips offers it) where the video can't be cut here.
  A re-cut replaces only the file it was cut over (`replaceCustomItemR2Url`, as
  `replaceClipR2Url` for plays): a trim or a newer send that landed meanwhile
  stands. Opening a playlist runs the same check for each game with a shared file,
  a custom row's too (`gamesToReconcile`), once per game per session: a sync changed
  on another computer or by the cloud games' shared sync is put right there.
- **New clip from game…** (the Add clips menu, behind the flag) opens the game view
  at the clip the keys are on (a custom clip opens at its anchor play), else the
  playlist's first game with its video, with `?clip=1` (the composer opens on that
  play once the footage is placed) and this playlist as the collect target, so
  Save and add puts the new clip in it.
- Show Clip in Game (⌘G) on a custom row opens its game at its anchor play.

## Add clips and Teams Plays

The editor's Add clips sheet (`components/editor/clip-browser-panel.tsx`), the
report's Add clips and a team's Plays (`components/team/team-plays-view.tsx`)
list the coach's own clips of the games shown among their plays
(`lib/custom-clip-rows.ts`: one read of the games' clips, `useOwnClipsOf`;
`timedClipsOf`, `ownClipWords`). There are no video times to sort by there, so a
clip goes after its key play and the plays logged with it (`withClipsByAnchor`;
"Where a clip is listed"). On the shared play row (`PlayRowCells`' `ownClip`): a
play's columns with scissors where a play has its dot, what it is called, who is
in it and its length; the count line counts clips apart. Filtered where a filter can apply (quarters,
players in Who, labels), played from their own stretch, labelled ("Label this
clip"), added as clips of their own. In Teams Plays a clip is on the side of
whoever is in it (either side when it names no one) and never among picked plays
(`teamPlayRows`' `customsOf` in `team-video.ts`). These lists are not behind the
flag: they show whatever clips exist.

## Players: web and mobile

`buildWatchItems` (`packages/shared/lib/watch-queue.ts`) takes the clips read for
the playlists (`listCustomClipsByIds`, which RLS lets a recipient read) and puts
each one that is shipped and readable in the list as a `kind: "custom"` item; one
not uploaded or not readable is left out, as a play's is.

- **How it reads: as any clip.** A player needn't know a clip is the coach's own
  rather than a play, so its row and card put the same things in a play's places:
  - the title where a play's kind goes (`customWatchTitle`): its name, else its
    key play's kind ("Trea i"), else just "Klipp" / "Clip". **Never its labels**:
    they are the coach's words;
  - who is in it where a play's player goes (`customWatchPeople`): beside the
    title on the web, first on the quiet line on the phone;
  - the period and clock on the line under it, formatted as a play's
    ("P2 · 01:55"; `customWatchWhen`), where its file starts in the game: the clock
    only where the game's whistles or a play near it can tell;
  - no length (a play's row has none) and no mark that it is the coach's own. What
    it can't have is a play's: no score (a player reads only some of the game's
    plays, so the score at its start can't be known), no shot distance or court.
- **The face** is the first person in Who; a frame of the clip when it names
  nobody. "Mine" is the player being anywhere in Who.
- **Effects**: drawings and slow motion in the file's time (`customWatchEffects`,
  from the key's window).
- **Watched**: `custom_clip_views` under `<playlist>:c:<clip id>`
  (`customClipViewKey`); progress, Resume and the feed's counts take the same rows
  the list shows.
- Web: `apps/web/src/components/playlist/watch-view.tsx`, `ClipRow.tsx`,
  `use-shared-playlists.ts`. Mobile: `apps/mobile/src/app/(app)/playlists/[id].tsx`;
  JS only, shipped as an OTA.
- The desktop's own players' page still plays a play's clips only and leaves
  custom ones out of its counts.

## Scouting reports (step 7)

A custom clip is a report clip beside the plays (docs/scouting-reports.md, "The
draft"), keyed `<match>:c:<id>` in `placements` and `order`.

- **Placement**: placed by hand first, else the section of the **first** person
  in its Who (`personKeyOf`), else Their actions (the team section).
- The layout, the outline, Save as playlist, the share sheet and the builder take
  the clips read (`customClips`, by id); one not read is `missing` (`no_clip`).
  Pass them everywhere or the clips silently drop out.
- **Tiles and the outline**: its name, else its key play's kind, else "Clip", as the published page says it
  (its labels show as chips, as a play's do, never as its title too); its clock
  where it starts. Edit clip edits its row (trim from its own ends,
  note, drawings, slow motion, labels). New report from a playlist and Duplicate
  copy them.
- **Published** as a `kind: "clip"` block (`customClipWords`), always
  `type: "custom"` (`isCustomReportClip`): its name, else its key play's kind,
  else "Clip" for `label`, never its labels, and never a play's badge or colour
  (a renamed clip would wear a kind of play it isn't called; the outline's strip
  is neutral for the same reason). `period` and `clock` are its key play's, else
  where its file starts (`gameMomentAt`; the period alone where the clock can't
  be read, neither without a synced game).
- **A report's games must carry their plays** (`lib/use-report-workspace.ts`
  merges `listEventsForMatchesChecked` into each game). Without them a custom
  clip's tile and outline row have no clock and the published page has none
  either.

## Highlights (step 8)

- **Cut from the game** in the highlight editor (`pages/highlight-project.tsx`,
  `saveCutAsClip`) also saves the cut as a custom clip, once, at the cut, with the
  cut's anchor (`anchorFor`), so a resync moves both alike. Its id goes on the
  cut's source (`ClipSource.customClipId`, kept through parse, rebase, split and
  duplicate). Later trims, splits and duplicates are the highlight's own edits and
  don't change the clip; an undone cut leaves the clip in the game. Not without the
  flag, a space, or on the sample game; a failed save keeps the cut and takes the
  id off (`forgetCustomClip`, outside the history), reported to Sentry.
- **Make a video…** from a playlist (`projectFromPlaylist`,
  `packages/shared/lib/highlight-from-playlist.ts`) turns each custom row into a
  clip of the stretch it plays (`customItemWindow`) with its effects, crop and
  note, and its `customClipId`. A row whose clip isn't passed is left unplaced.

## Cloud games

A cloud game (`cloud:<key>` video, docs/cloud-games.md) takes custom clips the
same way: the clip is in its video's seconds and follows its sync as any clip
does. The composer's filmstrip reads a cloud game's frames over https from its
signed copy (`resolveVideoInput`; `grab_frames` takes an https URL), signed when
the composer opens.

## The release flag (`apps/desktop/src/lib/release-flags.ts`)

`customClipsEnabled()` gates **making** clips: the game view's Clip, I, O, X, the
composer and the clips in its list; the editor's New clip from game…; a highlight
cut saved as a clip. On everywhere, release builds included, unless
`VITE_CUSTOM_CLIPS=off` (released with the desktop release after 2.2.1, once the
migrations and presign-upload were on prod). Headless runs have it off; a spec turns it on with
`__headlessCustomClips`. Reading is never gated: the editor, Add clips, Teams
Plays, reports, the web and the phones show whatever clips exist.

**Release order**: the three migrations and presign-upload to production first
(a released app ignores the rows and the keys); then the web from main and the
mobile OTA (the players' side); then the desktop release that turns the flag on.

## Analytics (`packages/shared/types/analytics.ts`)

- `custom_clip_created`: `via` (button, key, row, io, play, editor: New clip from
  game…, highlight_cut: sent with `length_s` only), `prefill` (possession, fixed,
  io, play), `length_s`, `in_moved` and `out_moved` (the coach moved the edge the
  composer proposed by 0.25 s or more), `labels`, `players`, `named`, `and_add`.
- `custom_clip_edited`: `length_s`, `range_changed`, `labels`, `players`, `named`.
- `custom_clip_deleted`: `via` (key, menu), `in_playlists`.
- `custom_clip_cancelled`: `prefill`, `seconds_open`.

## Known gaps, not built

- A stale "in playlist" mark: after a custom clip is taken out of a playlist in
  the editor, its row can still show it as in that playlist until the playlist is
  read again.
- The old R2 files of a re-sent clip (a changed range or trim) are not deleted:
  `clearShippedCustomClip` clears `r2_url` but queues nothing for the purge.
- A published report's "Clip" (a clip without a name or a key play) and a key
  play's kind are stored in English, as a play's label is, so the Swedish `/r`
  page shows "Clip" / "3PT made"; the players' watch lists say "Klipp" / "Trea i".
- New clip from game… appends the new clip at the end of the playlist, not after
  the selected clip.
- No composer inside the editor itself: a clip is made in the game view.
- A hand-set clip stays where it was saved when the game's video is swapped for a
  different cut (see "When the sync changes").
- The composer's draft lives in the game view: a held handle draws the view again
  on every move. Not measured on a long game; profile before turning the flag on.
- The desktop's players' page doesn't play custom clips (above).

## Checking it

- `npm test` in `packages/shared`: `custom-clips`, `possession`, `clip-composer`,
  `custom-clip-views`, `watch-queue`, `sync-follow`, `report-custom-clips`,
  `highlight-from-playlist`, `team-video`, `add-clips-games`, `playlist-history`,
  `labels-db-assignments`.
- Headless in `apps/desktop`: `C-custom-clips` (the composer), `C-custom-clips-editor`
  (the editor), `C-custom-clips-add` (Add clips), `C-custom-clips-video` (Make a
  video…).
- SQL probes against staging, rolled back: `supabase/tests/custom_clips.sh` (RLS,
  the checks, the player's side, the reorder; `RLS_PREFLIGHT=<migration>` before
  it is applied), `scouting_reports.sh` ("a coach's own clip": the report's key
  checks), `move_to_club.sh` (clips moved and merged).
