# Highlights

The desktop's **Highlights** pages: a highlight video made in the app, from the
plays the stats already know, on a timeline, without CapCut or iMovie. Players
make their own (game recap, single play, season mix, recruiting tape); club
staff make a player's or the team's (team recap, player of the game).

Behind `VITE_HIGHLIGHTS_PAGE=on` (`apps/desktop/src/lib/release-flags.ts`)
until it ships. The automatic framing calls Claude; `VITE_HIGHLIGHT_FRAMING=off`
centres every clip instead and makes no calls (tests and the headless suite run
with it off).

## Where it lives

- **`/highlights`** (`pages/highlights.tsx`): a ready-made highlight per game and the space's saved highlights.
  - **Suggestions** (`packages/shared/lib/highlight-suggestions.ts`, `components/highlight/suggestions.tsx`): a
    game recap of each of the player's games (a club: a team recap of each of its own team's games), made by the
    same rules a click uses (`createProject`, framing off), so a card's plays and length are what opens. With no
    highlight yet the best game is shown large ("Make my highlight"). A click makes it and opens it in Review,
    playing once (route state `{ view: "review", play: true }`). A game with its highlight isn't offered again;
    games that can't make one (no video here, not synced, no plays) are listed under "Not ready yet".
  - Stills are the whole frame cropped to 3:4 around its middle, not a centred 9:16 window.
  - A player says who they are first ("Who are you?", `PlayerPicker` in `highlight-parts.tsx`, saved to
    `my_players`); Change brings the picker back.
- **New highlight** (`components/highlight/new-highlight.tsx`), behind the toolbar's button: every kind, who it's
  about and which games. A club whose own team isn't in its games gets this form as the page instead of
  suggestions. The kind only sets defaults (shape, target length, order, cards, labels).
- **`/highlights/:projectId`** (`pages/highlight-project.tsx`): the editor, in two views of the same video (below).
- **Make a video…** in a playlist's Export menu (`pages/playlists.tsx`, `handleMakeVideo`): see "From a playlist".
- **`/highlights/sequence-lab`**: the preview player's measuring page, linked from the toolbar in dev builds only.
- **Players' desktop** (signed up as players, their own space): Highlights is the first sidebar row (⌘1,
  `sidebarLayout`'s `player`), the app opens there once the space has a game of their own (`startPath`'s
  `playerWithGame`), and Getting started is four steps (account, import, first highlight, send to phone).

## The project

A highlight is its own document, not a playlist: a play may appear twice, a
clip may be any stretch of a game, and clips split.

- **Model:** `packages/shared/lib/highlight-project.ts`, `HighlightProjectDoc`
  v1: format (9:16 or 16:9), preset, subject (a player or a team), games,
  items (clips and cards), music, game sound level, target length.
- **A clip** has `in`/`out` in the source video's seconds and carries its
  crop (pending, auto, manual, centre), slow-motion stretches, freeze-frame
  drawings, a replay, zooms, texts, graphic, volume. It keeps its anchor play
  and where that play was, so a game's re-sync moves the whole clip
  (`rebaseProject`, the same rule as `followSyncChange`).
- **Suggestions never overwrite:** `createProject` picks once
  (`highlight-picks.ts`); "Add your next best plays" (`fillToTarget`) is the
  only way more suggestions come in later.
- **Saved** in `highlight_projects` (migration `20261202100000`, owner-only
  RLS, `content` ≤ 512 KB, `revision` catches a second computer), autosaved by
  `lib/use-highlight-project.ts`. Undo and redo cover every change; a drag is
  one step, on release.

## Review, the first view

The editor opens on **Plays** (Review): the plays in the video as a list beside a large preview
(`components/highlight/review-view.tsx`), more of the subject's best plays to add (`nextBestPlays`), and three
switches: text on plays, a slow-mo replay of the best play (`setBestReplay`), game sound (`setGameSound`); shared
rules in `packages/shared/lib/highlight-review.ts`. **Timeline** is the other side of the switch at the toolbar's
leading edge (`highlight-view-switch.tsx`); the view used last is kept per user (`getHighlightView`).

- The preview is one element in both views (the grid's second child): switching never remounts the stage or
  stops the video. In Review an edit doesn't stop it either (`useSequencePlayer`'s `keepPlaying`).
- A row selects and seeks; it moves by drag (`editor/use-list-drag.ts`), ⌥↑ / ⌥↓ or its menu (⋯ and right-click);
  it goes with its ×, the menu or Delete, with Undo on the message (a put-back edit, not ⌘Z).
- Framing shows on a row only while it works or wants a look; Edit framing opens the framing editor, with the
  list hidden so the whole picture has the width.
- One primary action: Send to phone in a personal space, Save video in a club.
- A large Play over the first frame while the video waits at its start (`ProjectPreview`'s `startGlyph`).

## From a playlist

`projectFromPlaylist` (`packages/shared/lib/highlight-from-playlist.ts`) copies a playlist's clips (the selection,
else all) into a new project with subject `{ kind: "clips" }`, preset `"custom"` and `origin` (the playlist, linked
from the editor's toolbar). The playlist is not changed.

- A clip keeps its stretch (`clipBounds` with the playlist's clip length and the clip's trim, `trimmed: true`),
  its drawings and slow motion (the same types), its vertical crop (as manual framing) and its note (as text on the
  clip). A coach's own clip (a custom row) comes along as the stretch its row plays (`customItemWindow`, the clip
  where it is now with the row's trim), with the same effects, anchored to the clip's play where that play is now,
  and its id on the clip's source (`customClipId`). Text cards come along; stats cards, sample-game clips, unplaced
  plays, custom clips the playlist couldn't read and anything past 200 items are left out and named in a toast.
- The Plays panel lists every play of either team, one per event (`subjectPlays` with `{ kind: "all" }`); no hook,
  intro or player of the game card, no length target, no suggestions.
- Framing only on request ("Follow the players", in the video's settings and in Review): each clip is a model call.
- No end card when the export has no watermark (Pro, Franchise with it off).
- Locked as the playlist's export is (`canExport`), at the menu and when saving or sending
  (`highlightExportAllowed`).
- The editor reads the games a project cuts from by id (`lib/use-project-games.ts`): another coach's game shows
  only its clip plays and counts as video missing; an archived game keeps its clips.

## The editor

- **Plays panel** (`plays-panel.tsx`): every play by the subject in the
  project's games, in the shared play row. `+` adds a play after the
  selection; a checked play is already in the video. **Cut from the game**
  picks any stretch; cuts stay open for the next one, and each game lists
  "Your cuts". The scrubber marks the stretches already used. With custom clips
  on (`customClipsEnabled`), a space and the coach's own game (not the sample),
  each cut is also saved as the coach's own clip (`custom_clips`, same stretch
  and anchor) and its id kept on the cut's source (`customClipId`). Saved once,
  at the cut: trims, splits and duplicates later are the highlight's own and
  don't change the clip; an undone cut leaves the clip in the game. A failed
  save doesn't stop the cut (Sentry, and the id is taken off again).
- **Preview** (`project-preview.tsx`, `preview-stage.tsx`,
  `lib/sequence-player.ts`): one `<video>` element plays the sequence; over a
  cut, a still of the next clip's first frame hides the seek. 9:16 is cropped
  for real with the same path the export uses. Dragging the picture moves the
  window at that moment.
- **Timeline** (`timeline.tsx`, maths in `packages/shared/lib/highlight-timeline.ts`):
  one magnetic track of clips and cards. Drag to reorder, drag an edge to trim
  (the game outside the clip shows dimmed), split at the playhead. Zoom
  (`use-timeline-zoom.ts`): a pinch or ⌘-scroll zooms around the pointer; the
  buttons, the slider and + / − zoom around the playhead (kept in place, or
  brought to the middle when out of view); Fit (Shift+Z) shows the whole video
  and is as far out as it goes; double-click a clip to fill the view with it.
  Each step writes the scale and the scroll in the same frame, and a new zoom
  takes over a running one. Under each clip:
  - **Effects lane** (`effects-lane.tsx`): slow motion, freeze frames and zooms
    as blocks you move and trim, stacked in rows when they overlap. The `+`
    appears in an empty part of the lane after a short pause. Selecting a block
    opens it alone in the inspector (`effect-inspector.tsx`): Duplicate (⌘D) and
    Remove act on it, not the clip.
  - **The replay** sits after its clip: drag it to pick the moment, drag an end
    to make it longer.
  - **Follow badge** on 9:16 clips: how the window follows (automatic, check
    it, set by you, centred).
  - **Music block** (`music-block.tsx`): drag to move the song, drag an end to
    cut it, Option-drag (Alt on Windows) to pick the part of the song, corner
    handles for the fades. A waveform from the decoded song.
  All the blocks share one pointer hook, `use-block-drag.ts`.
- **Side panels** (`panel-edge.tsx`, `use-panel-widths.ts`): drag the edge of
  the Plays view's list, or the Timeline view's plays list and inspector, to
  make it wider or narrower; a double-click puts the usual width back. Widths
  are kept on this computer, and the preview never gets narrower than 22rem
  (the panels give way first on a small window).
- **Inspector**: the video's settings when nothing is selected (shape, labels
  on plays, cards, game sound, music), otherwise the selected clip, card,
  effect or song, with "‹ Video" back. An empty click on the timeline and Esc
  also go back.
- **Framing** (`components/framing/`, maths in
  `packages/shared/lib/crop-path.ts`): Edit framing shows the whole picture
  with the 9:16 window over it, from the clip's first frame. Click where the
  player is; click again at another moment to pan; points sit on a lane and
  can be moved or deleted. Record (R) plays the clip slowed and the window
  follows the pointer only while it's held, and stays where it's let go.
  Enter is Done. The same editor is the playlists' vertical crop.
- **Automatic framing** (`lib/use-project-framing.ts`,
  `lib/highlight-framing.ts`): once per play, only for clips in 9:16
  projects, three at a time. Cached in `highlight_framings` by the
  recording's fingerprint (migration `20261202110000`), read and written
  through `find_highlight_framings` / `save_highlight_framing`, so a second
  computer or another coach with the same file makes no call. It never blocks
  editing or export: a pending clip is shown and exported centred.

### Keys

Space play/pause · K pause · L play · J one second back (WebKit can't play
backwards) · ← → a frame, with Shift a second · ↑ ↓ the clip before or after ·
I / O set the clip's start or end at the playhead · S or ⌘B split · Z zoom the
picture at the playhead · + / − zoom the timeline around the playhead, Shift+Z
fit it · ⌘D duplicate · Delete remove · ⌘Z undo, ⇧⌘Z redo (Ctrl+Y on
Windows) · Esc back to the video's settings. ⌘ is Ctrl on Windows.

## Effects

- **Slow motion** ½× or ¼× over a stretch of a clip. Where it meets normal
  speed inside the clip it eases in and out over about 0.4 s of video, inside
  the stretch (its edges keep their place in the game); at the clip's ends, a
  freeze or another slow stretch it switches straight (`segmentTimeline`'s
  `ease`, `packages/shared/lib/clip-timeline.ts`). The game's sound slows with
  the picture and drops in pitch, like a slowed record, or is off with the
  stretch's Game sound switch (faded out over the ease in, back over the ease
  out). The export draws in-between frames (`minterpolate`, at 720 px high,
  before the picture is scaled to the export's size), so slowed motion stays
  smooth; the preview steps through each ease in four speeds and can't draw
  those frames. Playlists' slow motion keeps its straight switch and its
  pitch, as their web and phone players play it live, and gets the drawn
  frames in its export too.
- **Freeze frame** holds a frame with a drawing (the playlist editor's draw
  tools), for a chosen time.
- **Slow-mo replay**: the key moment again, slowed, right after the clip. It
  is slow from its first frame to its last (no ease), with the same Game sound
  switch.
- **Zoom** (`packages/shared/lib/highlight-zoom.ts`): 1.25×, 1.5× or 2× on a
  point, easing in and out over 0.35 s. Aimed by pressing and dragging on the
  picture (`zoom-point.tsx`). The preview scales the video with a CSS
  transform; drawings during a zoom zoom with the picture.
- **Text**: the play's label, the name-and-stats hook, or your own lines, on
  the whole clip or part of it. **Cards**: intro (recruiting), text, player of
  the game, result, and the end card.

## Sound

Game sound for the whole video and per clip (silence for a source without an
audio track). One song from the user's own file: where it starts and stops in
the video (`at`, `until`), which part of the song plays (`offset`), level,
fades, and "Lower the game sound", which ducks only the clips under the song.

The preview plays the song from memory with Web Audio (`lib/song-audio.ts`,
`lib/use-preview-sound.ts`), read whole over `stream://` in ranges. **Never
stream long audio on an `<audio>` element over `stream://`:** a WAV read stalled
inside AVFoundation and froze the whole page (2026-12-02).

## Export

`packages/shared/lib/highlight-export-plan.ts` turns the document into
segments (clips as `range` segments, cards painted as images by
`lib/highlight-painter.ts` / `lib/card-painter.ts`); `lib/highlight-export.ts`
hands them to Rust (`src-tauri/src/lib.rs`).

- 9:16 is 1080×1920, 16:9 the app's 1280×720.
- The crop path is baked into dense points (`bakePath`); zooms are a
  `perspective` filter per segment (`build_zoom_filter`), not scale + crop:
  `crop` reads its input width once, so the zoom went to the top-left.
  `export_zoom_lands_where_the_preview_shows_it` checks it pixel by pixel.
- Music joins in the concat pass: `atrim`, `volume`, `afade`, `adelay`, `apad`,
  `amix normalize=0`, `alimiter`. `release.yml` checks the arm64 ffmpeg has
  these filters.
- The watermark is on unless the plan is Pro or Franchise and the space turned
  it off (`highlightWatermark`); the preview shows it whenever the export
  will. The end card is never watermarked.
- **Send to phone** uploads a just-exported file without rendering again
  (Rust's `ExportedFiles`).

## Analytics

PostHog events start with `highlight_` (`packages/shared/types/analytics.ts`):
project created, opened and deleted; clips added, cut, split; framing
completed and adjusted; zoom, card, drawing and music added; format changed;
undo; the view switched (`highlight_view_changed`), a suggestion opened (`highlight_suggestion_opened`), a video made from a playlist (`highlight_made_from_playlist`); and `highlight_rendered` with what the video is made of
(`projectUsage`: counts per tool, no names or text). `highlight_sent_to_phone`
when it goes to the phone.

## Tests

- vitest in `packages/shared`: `highlight-project`, `highlight-timeline`,
  `highlight-zoom`, `highlight-export-plan`, `highlight-sequence`,
  `crop-path`.
- cargo in `src-tauri`: golden filter strings, plus `-- --ignored` end-to-end
  exports against the bundled ffmpeg (music delay, zoom position).
- Headless: `P-highlights` (Review, the suggestions; the other tests pick the timeline with an init script),
  `P-highlight-from-playlist`, `F-esc-crop`, `Z-highlight-sequence` (fixture
  video, framing off, `highlight_projects` kept in the spec, nothing written to
  staging).
- **Not covered by automated tests:** Windows (WebView2), and the release
  arm64 ffmpeg (only CI's filter check).
