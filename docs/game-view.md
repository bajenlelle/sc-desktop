# The game view

`/matches/:id` on the desktop opens on the whole game: the footage with the
game's timeline right under it, and beside them a list of its plays that
follows the footage. The timeline is the story of the score and a way through
the game. From the page a coach collects plays into a playlist and labels
them. The same game as numbers is **Stats**, and where a game gets ready to
watch (its video and sync, then its title, colours and rosters) is **Details**:
one **Game | Stats | Details** switch (see "Stats" and "Details" below).

Built after a contact at the federation called a full game view the page that
matters most, and the first coach interview asked for the same things: jump
between quarters, a marker for every timeout, the plays after a timeout, the
stretch where a game turned.

## The page (`apps/desktop/src/pages/game.tsx`)

- `GamePage` is the route's host. It opens on **Game** when the video plays on
  this computer and the game is synced, else on **Details**
  (`MatchDetailPage`, which gets the switch as a `viewSwitch` prop and the way
  to the Game view as `onOpenGame`).
  `?view=details|game` names a view outright, `?play=<eventId>` opens the game
  on a play, and every `openQuarters` link lands on Details.
- **Only one view is mounted.** Details' tip-off picker has a video of its
  own, and two decoders on one file is how paused frames go black. The game is
  read again when Game is entered from Details or from outside (Games, a
  link), so a sync changed in Details shows; a tab switch serves the copy read
  on this visit until any `matches-changed`, or for 10 minutes. Stats shows
  the copy it has while that read runs; Game waits for it.
- **The switch holds still across views.** Each view draws its own toolbar, so
  every loading state draws the same one (the game's title, the switch) and
  shows its spinner only after 300 ms (`DelayedSpinner`); the switch's fill has
  one fixed `layoutId`, so it springs from the pill it left to the new one as
  in a single toolbar.
- A game comes back as it was left: its position across launches
  (`localStorage`, `scoutable_game_positions`, the thirty games left last), and
  for the app session its filters, quarter zoom, list scroll and (on a switch
  between open games) view (`lib/game-tabs.ts`), labels and playlists shown at
  once and read again behind. A link to a play opens without the filters.
  Not kept: the Filter popover, the selection, and Undo for adds made on an
  earlier visit. All of it but the position is dropped when the signed-in
  user changes (sign-out doesn't reload the webview).

### Open games (the game tabs)

- **One mounted view, no hidden videos.** An open game is a remembered game,
  not a page kept alive: switching remounts the page on the other game, so
  there is still one decoder (`lib/release-video.ts`), and the memory above is
  what brings it back as it was left.
- **They are rows in the sidebar, under "Open games"**
  (`components/shell/open-games.tsx`), there from any page. Decided
  2026-11-20: the tabs used to be a bar above the game page (2.0.0), and
  leaving the game for a playlist hid them, so the way back was Games → the
  game. With the rows in the sidebar the bar showed the same thing twice and
  was removed (Arc and Edge's vertical tabs have one tab list, not two), and
  the game got its 44 px back. Everything the bar did moved with it:
  - The caption's **+** opens the game picker (`game-tab-picker.tsx`,
    `packages/shared/lib/game-picker.ts`): the Games page's games in the
    that page's order, archived ones left out, searched by title and team. An
    open game says "Open" and choosing it goes to it; Return opens the first.
    New Tab (⌘T, File menu; Ctrl+T without a menu bar) opens the same picker.
  - A row is the game's title alone, starting at the caption's edge (no icon:
    a team-colour bar there read as a missing logo, 2026-11-20), cut short
    team by team ("Fryshuset Bask… vs AIK", `tabTitleParts`), with the whole
    title and date as a tooltip. The game on screen is the selected row, and
    the Games row is not. A switch selects its game from the click, before
    the page has drawn (`setHeadingToGame`): the router keeps the page it
    leaves on screen until the next one is ready, and closing the game on
    screen otherwise lit Games for a moment, then the next game.
  - A row lights on the press and opens on the release, so a press can turn
    into a drag that moves it without opening anything (framer-motion's
    `Reorder` on y; the others slide aside on the app's springs, no bounce;
    reduced motion fades). While it moves the order is the list's own, and it
    is kept when the row is let go (`orderGameTabs`): written on every swap,
    as it was, the order redrew every page that reads the open games and
    rebuilt the Window menu, and opening on the press loaded a game mid-drag,
    which made the drag stutter.
  - Its × (on hover or focus), a middle click and its menu (Close Tab, Close
    Other Tabs) close it. The game on screen can't be closed while it is the
    only open game: there is no game to give the page to, and the toolbar's
    back button leaves the game. From another page any row closes, the last
    one too.
  - The keyboard: Tab stops once on the rows; ↓ and ↑ move along them and
    wrap, Home and End go to the ends; Return or Space opens one (the arrows
    only move the focus: a game takes a moment to open); Delete closes it and
    the focus goes to the next row. A click doesn't take the focus: the game's
    keys go on working.
- **With the sidebar hidden** the rows are out of sight, so the game's title
  in the toolbar becomes their menu (`GameTitle` in
  `components/game/game-toolbar-parts.tsx`, as Xcode's jump bar): the open
  games, the one on screen checked, and New Tab…, which opens the picker under
  the title. ⌘T off the game page with the sidebar hidden shows the sidebar
  for the picker.
- Six at most: a seventh game quietly closes the one shown least recently
  (no notice since 2026-11-26: it was noise); Reopen Closed Tab (⇧⌘T) brings
  it back. New games go first, at the
  top of the list, where the newest is easiest to find (since 2026-11-25; an
  open game shown again keeps its place, so a row never jumps from under the
  pointer). Open teams do the same.
- **The keys and menus work from any page** (`components/game/game-tab-keys.tsx`,
  drawn by the window's layout, so it answers wherever the coach is):
  - ⌃Tab and ⌃⇧Tab, and the Window menu's Show Next Game Tab (⌘⇧]) and Show
    Previous Game Tab (⌘⇧[): on the game page they step through the open
    games and wrap; from another page they go back to the game shown last.
    Not while a dialog is open.
  - The Window menu lists the open games, the one on screen checked, as a Mac
    app lists its open documents (`menu_open_games` in `src-tauri/src/menu.rs`
    rebuilds the list; a choice arrives as `open-game:<id>`). No menu bar on
    Windows, so no list there.
  - Reopen Closed Tab (⇧⌘T; Ctrl+Shift+T) puts the game closed last back in
    its place, as it was left. The last ten, for the visit, in memory: games
    the coach closed and ones that made room, not games deleted or moved to
    another space. Several closed together (Close Other Tabs) come back one at
    a time, each where it stood (`closedGameTabs`).
  - ⌘W closes the game on screen while another is open, and the window
    otherwise. The File menu has Close Tab and Close Window, as Safari does:
    with two open games or more on the game page, ⌘W and ⇧⌘W; otherwise there
    is no Close Tab in the menu and Close Window is ⌘W (`menu_game_tabs` puts
    Close Tab in and takes it out, because the menu library changes an item's
    shortcut but doesn't take one away). Close Window is closed natively, so it
    works where nothing in the webview listens. Both act only while the main
    window is in front: with the About panel or a file dialog in front, ⌘W is
    not for the window behind it. Close Tab also waits while a dialog is open.
    Without a menu bar, Ctrl+W closes the tab under the same rule
    (`packages/shared/lib/menu-shortcuts.ts`).
- **Games and the search mark the open games**
  ("Open"); a click on one goes back to it as it was left, with nothing to
  load. The search's Recent lists the open games first.
- **They come back after the app is quit.** Per user and space in
  `localStorage` (`scoutable_game_tabs:<userId>:<orgId>`;
  `apps/desktop/src/lib/game-tabs.ts` over the pure
  `packages/shared/lib/game-tabs.ts`), checked against the database the first
  time they are read on a launch, so a game deleted, renamed or moved since
  isn't offered as it was. Where each game was in its video comes back too
  (`scoutable_game_positions`, the thirty games left last). Signing out forgets
  that user's open games. A game of another space is never among a space's
  open games: a switch on its page goes to the new space's Games
  (`apps/desktop/src/lib/space-switch.ts`) and its tab stays in its own space,
  and its page reached anyway in the other space (Back, a reload, a link)
  drops the tab once the game is read. On any `matches-changed` the store empties its
  loaded-game cache and reads the open games again: renamed games take their
  new title, deleted ones and games moved to another space close (an empty
  read is taken as a failed one). Reversed 2026-11-20: they used to last the
  app session, because the bar showed only on the game page and yesterday's
  games would have turned up the next time any game was opened. In the
  sidebar they are in sight from the start.
- A switch between open games on the game page replaces the history entry
  (`replace: true`), as the Game | Details switch does: Back leaves the games.
  From another page it is a step like any link, and Back returns to that page.
  A switch first leaves the field being typed in, so a Details title saves;
  and a playlist write still out from the game it leaves lands before the next
  game reads or writes that playlist.
- Not built, and why (looked up 2026-11-14 against W3C's Tabs pattern, NN/g's
  tab guidelines, Safari, Chrome, Notion and VS Code, and again 2026-11-20
  against Arc, Edge's vertical tabs and Figma): ⌘1–⌘9 for the nth game (⌘1–⌘6
  are the Go menu); a Games click that changes the game in a row and doesn't
  open a new one (a row per opened game is what lets games be found again; the
  notice at the cap is its price); moving a row with the keyboard; a "Pick up
  where you left off" card (the open games already come back in the sidebar,
  and the app opens on the page the coach left on).

### Ways into the game

The game is where a playlist's clips come from, so the places that name a game
lead to it, as references in the text, not new buttons:

- **The editor's subtitle** (`components/editor/editor-toolbar.tsx`): "12 items
  · Fryshuset vs AIK" names the playlist's one game, and the name opens it;
  with several, "3 games" opens a menu of them with their clips, in the order
  the playlist first uses them (`packages/shared/lib/playlist-games.ts`). Quiet
  until pointed at, then the link it is. A game Games doesn't hold
  (deleted, another space) is left out.
- **Show in game** on a clip row's menu, and Go → Show Clip in Game (⌘G,
  Ctrl+G; ⇧⌘J was first, and other apps' global keys such as Notion's took
  it): the clip's game at that play (`?play=<eventId>`), as Final Cut's
  Reveal Source in Browser lands on the source at the same frame. The
  menu item is for the row the keys are on, else the clip playing, and is off
  elsewhere. The game's title on a row is not a link: the row is already a
  target for the press, selection and drag, and a link inside it would fight
  them.
- **A shared playlist's footage** (`components/playlist/watch-view.tsx`): for a
  coach, the game under the footage is named, and opens at the clip's play
  when the game is in the space's Games. Players get the name only.
- **Back goes the way it came.** A game opened from a playlist shows
  "‹ {playlist}" where it otherwise has "‹ Games" (`GameBackButton`), as the
  editor shows "‹ {game}" when it was opened from a game; it reopens that
  playlist (the editor, or the shared playlist). It is remembered per game
  for the visit, across the Game | Details switch and a return through the open
  games; opening the game any other way makes it Games' again. The
  game's Add collects into that playlist (`setCollectTarget`).

### The player and its timeline

- **The play list on the left, the play on the right**, as in Teams' Plays, Add
  clips and the editor: the eye goes from the sidebar to the filters, the list
  and then the footage it plays, and a coach who goes from a team's Plays to
  Show in Game finds everything where it was.
- **One unit, in the right column** (`game-watch-view.tsx`): the footage, the
  Now bar, the game's timeline, and under the track one line with the game's
  facts and the sync's control. The timeline is as wide as the footage and sits 44 px
  under it, so the control is by what it moves; the play list has the other
  column's whole height. The stage is as large as its column allows once the
  Now bar and the timeline have their room (`UNDER_STAGE`, `useStageFit` in
  `components/plays/use-stage-fit.ts`, which Teams' Plays shares). A sync
  warning opens at the foot of the column: plays past the video's end (the
  quarters are set in Details), two quarters that overlap (Check sync), or a
  recording that starts after tip-off. The sync itself is checked and fixed
  here, on this video: see Sync.
- **The divider between the columns drags** (`components/ui/resizable.tsx`):
  a narrower list, a larger player. The line thickens and darkens under
  the pointer and while it is dragged, a double-click puts the columns back,
  and the split is kept for the session (panel ids `player` and `plays`, which
  the saved layout is matched by).
- **One way through the video: the timeline** (revised 2026-11-26). The
  player's controls are docked under the footage, never over it, because the
  broadcast's score and clock sit at the foot of the picture and a sync is
  fixed by reading them (see "Player controls" in
  `docs/desktop-design-audit.md`). In the game view the controls hold the
  buttons and the video's time ("0:31 / 20:50") but no scrubber of their own:
  the timeline right under them is the scrubber, and warm-up, the breaks and
  what follows the final whistle are reached on it (the gaps between the
  quarters), with the arrow keys, or with a swipe. While a play's sync is
  checked, the controls get that play's clip as a scrubber, with the moment
  the sync has it at marked. In a window the player's controls don't
  repeat the quarter, clock and score, which the Now bar says right below
  them; in full screen, where there is no Now bar, they say what it would:
  the play's quarter, clock and score, or between plays where the video is
  ("Before tip-off", "Half-time · 42–51"; `betweenPlays` in
  `game-now-bar.tsx`).
- **A sideways swipe scrubs**: two fingers on a trackpad, or a mouse wheel
  turned with Shift, over the timeline or the footage, in full screen too. The
  playhead moves a pixel for a pixel on the timeline's own scale, so a zoomed
  quarter scrubs finer, and stops at the ends. Zoomed on a quarter the video
  isn't in, the video goes on from where it is at the strip's pace, never
  back to the zoomed quarter (`swipeTime`). A notch of a wheel turned with
  Shift is a small step (16 px), not the 100 px it reports. A gesture keeps
  the direction it started in: a scroll that drifts sideways never moves the
  video (`packages/shared/lib/wheel-scrub.ts`,
  `components/game/use-wheel-scrub.ts`). A playing video holds while it is
  swiped and plays on once the fingers have rested 400 ms; a press on the
  timeline, K or the label picker in that moment takes over, so the video
  never starts up under what the coach does next.
- **A scrub is one `game_view_seeked`**, sent when it ends, not one per
  frame: `via` is `scrubber` (the clip's scrubber while a play's sync is
  checked: a drag, or a key pressed on it, once however long it is held), `timeline_drag`, `wheel` (a swipe; one
  that rests longer than 400 ms and goes on is two), or `timeline` for a click
  on the timeline, with the kind of what was clicked: `time` (a second),
  `play` (a play's mark), `run` or `timeout`.
- **No mark per play for the whole game** (decided 2026-11-14, after an audit
  of the strip). It drew a tick per play in nine colours: some 430 in 665 px,
  a mark every other pixel, naming nothing the list beside it doesn't, while
  runs (three-pixel grey bars) and timeouts (small triangles) were the
  hardest things on it to see. And since a play was within four pixels of
  every point, a click anywhere jumped to a play's pre-roll and not to where
  it was made. The strip is the overview: Synergy's and Hoopsalytics' game
  views are built on the score graph (in Hoopsalytics a run is a stretch the
  coach marks), YouTube, the NBA app and Apple TV put a few chosen moments on
  the timeline and never every one, and the rule for large data is overview
  first, zoom and filter, then details on demand (Shneiderman). So the plays
  come out when they answer a question: a filter shows where its plays fall
  against the runs and timeouts, and one quarter has room for all of its own.
  Sources: [Synergy](https://support.synergysports.com/support/solutions/articles/77000565946-game-data-page),
  [Hoopsalytics](https://blog.hoopsalytics.com/see-what-happened-during-that-run-with-the-game-summary/),
  [Veo](https://support.veo.com/hc/en-us/articles/4454946199057),
  [Shneiderman](https://webspace.science.uu.nl/~telea001/uploads/VACourse/Shneiderman96.pdf).
- **Show on timeline** (added 2026-12-13): the runs, the timeouts, the
  largest lead and the clutch stretch can be hidden for a calmer strip, from
  one quiet button at the start of the line under the track (at the other end
  from the sync's control, so it never reads as part of the sync) and from
  View > Show on Timeline on the Mac (on only in the game view). The menu
  stays open while layers are switched, so the strip shows each change as it
  is made, and a hidden layer fades out (at once with reduced motion). A dot
  on the button says something is hidden, so a strip without timeouts never
  reads as a game without them. Only these four: the score graph, the
  quarters and the playhead are the timeline, and a filter's marks, a
  player's stints and the playlist's dots only come when the coach asks for
  them. A hidden run or timeout is gone as a target too (a click there is on
  its second, the hover line passes it by, the figures left take its rows),
  and Page Up and Page Down pass it by (`jumpShown`). The list keeps its
  timeout and run rows: the control changes only what sits next to it, and
  the list has its own After timeouts and Runs. Kept per computer for every
  game (`lib/timeline-layers.ts`, localStorage, `readHiddenLayers`), as the
  sidebar's state is; `game_timeline_layer_toggled` says whether anyone uses
  it, since customization is asked for more than it is used. One small
  control for all the layers, as
  [Final Cut](https://support.apple.com/guide/final-cut-pro/verb8e5d346/mac)
  (Clip Appearance in the timeline's corner),
  [Grafana](https://grafana.com/docs/grafana/latest/dashboards/build-dashboards/annotate-visualizations/)
  (annotation toggles, optionally in one controls menu) and
  [Frame.io](https://help.frame.io/en/articles/9105251-commenting-on-your-media)
  (comment markers shown or hidden) have it; the default stays the strip with
  everything on ([NN/g](https://www.nngroup.com/articles/customization/)).
- **Why under the footage** (decided 2026-11-14, after the timeline as a band
  across the bottom of the page read as detached from the video): players
  made for review attach the scrubber to the picture and put their marks on
  it (YouTube's chapters, Frame.io's comments, Hudl). A timeline across the
  bottom of the window is the editing tools' convention, where the timeline
  is the thing being worked on; here the plays and the footage are.

## Details (`apps/desktop/src/pages/match-detail.tsx`, `components/game/details/`)

Coaches come to Details to sync a game and to choose or re-point its video, so
the page leads with those (redesigned 2026-12-10 after the web design system,
`docs/web-design-system.md`, and research on Final Cut / Premiere / Lightroom
relink, Hudl / Catapult sync and Vercel / YouTube Studio status pages).

- **The hero** (`details-hero.tsx`), the page's one picture: a still from the
  video a minute and a half after the sync (ten minutes in without one), both
  crests while there is none and dimmed with "Video not found" over a missing
  file; the crests and the score; one meta line; and where the game stands
  with **one ink action** for it. The stage comes from
  `packages/shared/lib/game-setup.ts` (`gameSetup`, tested), read from the
  same `gameIssues` the Games page shows: no video → Choose video, missing →
  Locate, unreadable → Choose again, not synced → Sync the game (scrolls to
  the step, picker open), synced with a warning (jumps, overlap, ends early)
  → Check sync (the Game view, where its banner is), ready → Open game, with
  Build a playlist beside it.
- **Two numbered steps** (`setup-step.tsx`): only the next step carries the
  main action, a done step folds to a check that springs in.
  - **Video** (`video-step.tsx`): the file, its length, frame rate and folder
    (`~/…`), Change and Show in Finder. A missing file is first looked for
    near where it was (`lib/find-moved-video.ts`: the old folder and two above
    it inside the home folder, never the home folder itself, then ~/Movies;
    `nearbyVideoFolders` in `lib/video-relink.ts`), and one file by the same
    name is offered as **Use this file**. Other games of the space with missing files
    bring the bulk Find missing videos beside it.
  - A file linked to a synced game is checked against the length the sync was
    made on (`librarySummary.durationS`, `relinkVerdict`): the same recording
    says so in a toast, another length puts a warning on the sync step and
    turns its Adjust into the main action.
  - **Sync**: done, it shows a still of the very frame that was set (the
    tip-off or the basket), the time, and one line on the quarters
    (`syncSummary`); Adjust opens the workspace. Not done, the workspace is
    open: `SyncPointPicker` in its split layout (the footage left; the prompt,
    the tip-off suggestion, the set button and the first basket on the right,
    the quarters below them). A video that can't be watched here gets the
    typed times behind "Type the time…". Fix sync's From-this-play-on fixes
    are rows under it.
- **Folded below**: Game (title, date, each team's kit colour by its crest)
  and Rosters (both teams side by side, a league photo where the line matches
  a player in the plays by number or name, numbers otherwise), then Delete.
- Stills are drawn by ffmpeg (`useReportFrame`, `lib/report-frames.ts`), never
  a second `<video>`: the picker plays the same file.

## What it reads from the stats (`packages/shared/lib`, pure, tested)

| Module | What it answers |
|---|---|
| `game-timeline.ts` | Where each play is on the video (`buildGameTimeline`), which play is at second T (`playIndexAt`, `activePlay`, a clicked play is held through its pre-roll by a pin), where T is in the game (`momentAt`: before, live, break, after), and the strip's folded x axis (`gameScale`) |
| `game-flow.ts` | The score story (`gameFlow`): score after each play, quarter and final scores, lead changes, ties, largest lead, runs; which plays belong to which moment (`gameMoments`); a player's stints on the floor with each stint's score change (`onCourtStints`); the chart's geometry (`flowChart`) |
| `game-strip.ts` | The strip's rules: when it marks the plays (`stripShowsPlays`), where a run's score, a timeout's mark and the largest lead's figure go to keep clear of the team names and of each other, as far as two rows a side allow (`placeRunLabels`, `placeTimeoutMarks`, `placePeakLabel`; `lineAlongEdge` for a score that would sit on the graph's line), and what the pointer is on (`stripTargetAt`); the layers a coach can hide (`TIMELINE_LAYERS`, `readHiddenLayers`) and the Page Down stops they leave (`jumpShown`) |
| `game-marks.ts`, `game-marks-fill.ts` | Timeouts and period bounds (below) |
| `game-list.ts` | Which plays a filter keeps (`keepPlay`) and the list's rows (`gameRows`): period headers, plays, and the timeout, run and period-end markers between them |
| `wheel-scrub.ts` | Which wheel events are a sideways scrub and how far each one moves the playhead; a scroll up or down is never one |
| `clip-filters.ts` | The Add clips filter vocabulary. Byte-identical to the file on `feat/cloud-game-videos`, so the merge sees one file; change it there too |

- **The axis** is video seconds when the game is synced, wall-clock seconds
  when it is not (the list, the graph, collecting and labels still work
  without footage; a click then only selects a play).
- **The score is counted from made shots**, in feed order (period, game clock
  descending, action number). In the 51 Genius games checked on staging the
  made shots summed to the feed's final score every time; the feed's own
  running score is the fallback, and a game with neither draws the quarter
  bands only (and the plays' marks, when they are shown).
- **Named thresholds** in `game-flow.ts`: a run is `RUN_MIN_POINTS` (8)
  unanswered, clutch is the last `CLUTCH_SECONDS` (5:00) of the fourth quarter
  or overtime within `CLUTCH_MARGIN` (5), a quarter's start and end are its
  first and last `EDGE_SECONDS` (2:00). A play counts as "now"
  `ACTIVE_LEAD_SECONDS` before the playhead reaches it; a jump to a quarter
  lands `PERIOD_LEAD_SECONDS` ahead of it, and those seconds already count as
  the quarter.
- **Moments** (one at a time, under When in the Filter popover, combined with
  the rest): After timeouts, Quarter starts, Quarter ends, Clutch, Runs. Fast
  break is a Situation (the feed's own qualifier), so it isn't offered twice.
  Teams' Plays, Add clips and the editor filter by them too, each game's read
  from its plays and marks (`usePlayMoments`). "After timeouts" is
  the first shot, turnover or foul after each team timeout in the same
  quarter.
- **A filter keeps the game's frame.** Filtered, the list shows only the plays
  that match, and around them every period of the game keeps its header, its
  timeouts where they fell among the plays that are left, and its end: a coach
  looking at the made twos still sees every timeout and the final score. A
  period with no play listed keeps its frame too ("0 plays"). Only the period
  filter takes periods away, and a filter nothing matches shows "No plays
  match" instead of an empty frame. A run's row needs all of its baskets under
  it, so it is there unfiltered and under Runs only (`gameRows` in
  `game-list.ts`).
- **A play's row** is the shared play row (`components/plays/play-row.tsx`,
  the same in Teams Plays, Add clips and the editor), one line: the clock,
  the team's code when both teams are listed ("SÖD", `teamCode`), the event as
  a dot and a word, the player with up to two labels, the score after a
  basket (the scoring side's number bold), then Label and the playlist slot
  (+, or a ✓ once the play is in the target). What used to be the row's second
  line is in the Now bar, after the clock and score: the feed's qualifiers in
  words, "Lead change" or "Tied at 51", and "Before the video starts" for a
  play outside the video (`playDetails`), whose row is dimmed with the same
  words as its tooltip.
- **On court**: with a player chosen, "While on the floor" lists the plays
  during that player's stints (from `onCourtHome` / `onCourtAway`, exact to
  the gap between two plays) and the strip shows the stints as a band.

## Game marks: timeouts and period bounds

The import stores only clippable plays; timeouts and period start and end rows
are dropped, and they can't go into `play_by_play_events` because every
released app lists each row there as a clip.

- **Storage**: `matches.game_marks` (jsonb, nullable, an object of at most
  32 KB; migration `20261111100000_game_marks.sql`, probe
  `supabase/tests/game_marks.sh`). It inherits the table's RLS; released apps
  select `*` and ignore it. Shape (`types/game-marks.ts`): `{v:1, source,
  periods, timeouts[], basis}`; a timeout has its team (or officials), period,
  clock, wall-clock time, the restart time when the feed gives one, and the
  score.
- **Filled when a coach opens the game** (its Game view or Details), never as
  a sweep (`fillGameMarks`, called by `apps/desktop/src/lib/use-game-marks.ts`): one call to the
  `genius` function's `match` action, which answers from its cache for any
  imported game and touches no import allowance. Staging and production share
  Genius's monthly quota, which is why nothing walks a library.
- **Stale marks are read again**: `basis` is the play count and the first and
  last play time the marks were read against (`gameMarksStale`), so a
  re-import refetches.
- **Nothing depends on it**: any failure leaves the view without timeouts
  ("After timeouts" is disabled with the reason). A database the migration
  hasn't reached, or a game the coach doesn't own, keeps the marks for the app
  session only (outcome `unsaved`). The sample game, older imports with no
  feed id and other providers are skipped; feeds that keep timeouts as rows
  are read from the plays (`gameMarksFromEvents`).
- **Writers: the desktop and the cloud job.** The desktop writes them when a
  game is opened; the cloud job writes them on every copy it makes, synced or
  not (`loadGeniusGame`'s `gameMarks`, the value `fillGameMarks` would store).
  A desktop import still doesn't: it must never fail on a column a database
  hasn't got.
- **A tip-off needs Q1's start on the clock.** Details measures a tip-off (or
  a first basket) from the sync's own clock time, else Q1's start in the marks,
  read there and then when the game has none. Without one nothing is saved
  ("Tip-off not saved"): a sync with an empty clock time places no play.

## The desktop pieces (`apps/desktop/src/components/game/`)

- `use-game-playback.ts`: the video's position is never React state. The
  current play is, and it changes a few times a minute. A clicked play starts
  at its pre-roll and stays the current one for as long as the video is
  inside that run-up, whichever way it is moved there (→ and ←, a scrub, a
  swipe), so the lit row doesn't fall back to the plays that happen during
  the run-up; a jump to a quarter or a marker lets go of it. A jump to a
  place that leads to a play holds that play the same way, from the jump's
  own second until the play has happened: a timeout's restart leads to the
  play out of it (`afterTimeoutPlays`: the first shot, turnover or foul after
  it in the quarter; for a team's timeout, the play the After timeouts list
  puts under it, and an officials' timeout, which that list leaves out, leads
  to its play the same way), a run's
  start to its first basket. Whichever way the jump is made (the mark on the
  timeline, the row in the list, Page Up or Page Down), that play is the one
  on screen at once, so the Now bar names it and A, G and the label keys act
  on it. The play before the timeout was the current one until then, which
  read as the wrong play being marked; no play marked would have left
  nothing to add until the play had happened. A timeout that leads to no play
  (the quarter ended first), or to one the jump lands after, holds none
  (`pinToward`). Until the play happens the Now bar gives its clock and
  score, ahead of the picture: seconds from a restart, the whole timeout
  where the feed has no restart time. `nowKey` is the play
  on screen in the whole game (what the Now bar names and A adds); `activeKey`
  is the lit row, the latest play the filtered list shows.
- `game-timeline-strip.tsx`: hand-drawn SVG, no chart library. It draws the
  game's landmarks: quarter bands with their scores, the score difference
  around a zero line (home above), each run as a shaded stretch over the
  graph's height in its team's colour with its score printed ("15–0"; the six
  largest at the whole game's width, all of them in one quarter), each
  timeout as a pause mark on the calling side's edge with a hairline through
  the graph (so a timeout that ended a run reads as one), a line under the
  clutch stretch, the largest lead. The figures keep clear of the team
  names and of each other by rule (`game-strip.ts`): a run's score keeps the
  edge (a row in where the graph's line itself lies along that edge, so it
  stands under the line), a timeout's mark goes a row in for a name, a score
  or another mark, and the largest lead takes the row under them or, with
  none free, is left to the line under the track. A side has two rows: a
  third timeout of one side within a mark's width of two others stands on
  one of them, and a mark sent a row in by a name can meet a score the line
  sent there. Timeouts' hairlines are painted under all of
  them, so a figure's rim breaks the line. Breaks are folded into the gaps between
  the quarters, which still map to their footage. Under the graph is one
  lane: the playlist's plays as dots, always, and the listed plays as marks
  in one colour (home above the lane's middle, away below, a play the feed
  gives to neither team on it) when a filter is on or one quarter has the
  strip; zoomed, only that quarter's plays, which are there from the first
  frame of the zoom in and ride along with it (zooming out, they go as it
  starts). It answers the press by what the press is on, settled on
  pointer-down (`stripTargetAt`). On a second, the playhead goes to the
  pointer at once and follows 1:1, resisting past the ends. On a run, a
  timeout, a play's mark or a playlist play's dot the video is left where it
  is until the click is made or the pointer has moved 4 px (a drag, which
  takes the playhead up from there): moving it to the pointer first gave the
  video two places to go to within a moment, and WebKit now and then kept
  the first, so the timeout's row came up and the video played from the
  pointer. A release without movement is a click on what was pressed: a run
  (its first basket from the pre-roll, exactly as its row in the list starts
  it), a timeout (the place Page Down stops at for it, played, with the play
  it leads to as the play on screen), each with its
  row shown in the list, a play's mark or a playlist play's dot (that play
  from its pre-roll), else that second. Zoomed, only that quarter's plays are
  click targets: the quarter before ends at the left edge, and its last play
  is not there to be clicked. Double-click a
  quarter to zoom: the strip springs from the scale on screen to the
  quarter's. The quarters' bands are the zoom, with no control of its own (a
  menu beside the sync's control read as part of the sync): the band's line
  under the pointer says how, and zoomed in, "Whole game" at the start of the
  band row (or another double-click) goes back. The second click of a double-click, on anything, is the
  same visit: it asks for nothing again and is reported once. What the
  pointer is on is said in one line
  in the row under the track, by the pointer, inside the strip and clear of
  the sync's control beside it: above the track is the footage, and when the footage
  is as tall as the window allows there is no room for more below. For a run
  it gives the score and the clocks it went from and to (both quarters named
  when it crossed a break), and the time in the video is where a click would
  go (for a play, the start of its pre-roll). Where the column is too narrow
  for the line, the team's name is cut short first, and the time in the video
  is left out whole when that isn't enough. When a zoom moves the strip under
  a still pointer the line goes, and comes back about what is under the
  pointer once the strip is at rest. The words on the graph keep a rim of
  the page's
  colour so the line doesn't strike them through, and the team names start
  where the first quarter does, clear of the playhead when a game opens.
- `game-play-list.tsx`, `game-play-row.tsx`: rows are memoised, not
  windowed (one game's plays). The memo only holds if every prop keeps its
  identity: the view hands the list its handlers through `useStableCallback`
  (`hooks/use-stable-callback.ts`), a basket's score is the flow's own point,
  and the list itself is memoised, so a render of the view that changes nothing
  listed doesn't touch it. A new function or object per render draws every row
  again: ~100 ms a time in `tauri dev` with 460 plays, which made playback, the
  clip strip and the scroll stutter (2026-12-12). Nothing in the view keeps the
  video's time as state either (the clip on screen lets go from a listener). A
  row out of the list's view skips its layout and paint
  (`offscreenRowClass`: `content-visibility: auto`), except the current one,
  whose pill springs in from the row before. Add clips, which lists every play of up to ten
  games, draws only the rows near the view (`lib/use-list-window.ts`, rows of
  one height). The current row follows playback until the coach
  scrolls; "Jump to now", any seek, or scrolling back resumes it. A row has
  one mark for "now" (the tinted pill) and one for "picked to add" (the
  selection's fill). A press with the mouse doesn't take the keyboard's
  focus, as on the timeline's track: a clicked row would otherwise wear the
  focus ring from the next key press on, long after the game had moved past
  it, like a third mark. Tab still reaches the rows and shows its ring.
- `game-now-bar.tsx`: the play on screen in words, with Label (G) and Add (A).
  The player's name keeps room for its number and a few letters: in a narrow
  column the keys' hints go first, then the same-label-again button (⇧G still
  does it).
- `game-filters.tsx`: the game's own fields (team, on court, the Stats pick)
  around the bar every list of plays has (`components/plays/plays-filter-bar.tsx`,
  over `PlayFilters` in `packages/shared/lib/play-filters.ts`, shared with
  Teams' Plays, Add clips and the editor): the team switch, Filter (one
  popover: players by team, shot type, situation, When with the quarters and
  the moments, labels; its search narrows the choices, "#7" or a name) and
  Presets; the event chips; a token per filter that is on ("Player is #13
  Larsson ×"), as Linear draws them. Filter and Presets follow the scope on
  its line (in the game view the team switch fills the line, so they sit at
  its end). The editor has no bar: its toolbar's Filter opens the same menu
  in place (`usePlaylistFilters` in `components/playlist-filter-bar.tsx`),
  with Event and Game as fields since it has no chips, Presets at the menu's
  foot, and the tokens over the list only while something is on.
  Presets are saved per account and space (`filter_presets`,
  `lib/filter-presets.ts`) and shared with Add clips; a preset keeps plays,
  shot types, situations and labels, never the team or players, so the same
  one applies to any player: applying it leaves the Both/home/away control,
  the chosen players, "on court", the search, the moment and the quarters as
  they are.
- Reused as they are: `usePersistentVideo`, `PlayerStage`, `useFrameSeek`,
  `LabelPickerPopover`, the key scope (`game`) and `resolvePlayerKey`.
  `lib/use-clip-labels.ts` gives the view the labels of one game.

**Keys** (while the sync is checked or fixed, see Sync): the player's own (Space, K, J, L, arrows, R, M, F) as in the editor;
↑ ↓ the previous or next listed play; Page Up and Page Down the previous or
next marker (quarter start, timeout, run); 1–9 the start of that period; A
add; G label; ⇧G the same label again; ⌥1–⌥9 the label that has that key
(held: which key is which label); ⌘F the Filter popover, its search focused (in every list of plays).

**Picking plays** (the same in the game view, Teams' Plays and Add clips;
`packages/shared/lib/list-selection.ts`, research on bulk actions: NN/g,
PatternFly, Gmail, Material's contextual header, Apple Photos, Linear):
- **Selecting.** A plain click plays a play and keeps the picked ones picked
  (`clickSelection`'s `keepOnPlain`, a list with checks as in Gmail).
  ⌘-click toggles a play, as a press on the row's check does (under the
  pointer at the row's start; every row shows its box while anything is
  selected); Shift-click and Shift+↑ ↓ select a range (and play there);
  Return picks the play on screen or lets it go; Esc lets go. A selected row
  is a step darker than the playing row (`--row-checked` over
  `--row-selected`) and carries a filled check.
- **Select all.** The count line leads with a check (`PlaysCountLine`'s
  `selection`): none, some (a dash) or all of the listed plays the target can
  still take. A press selects them all ("Select all 62"), or lets them go
  when all are; ⌘A does the same and a row's menu has "Select all n". Plays
  the target already has are never selected.
- **What is selected is what is added.** A filter that hides picked plays
  lets go of them (`pruneSelection`), so the count never includes a play the
  coach can't see.
- **The bar.** While plays are selected the count line becomes the
  selection's bar (a toolbar named "Selection") in place, over the rows
  rather than a pill covering them: "12 selected", **Add 12 to {target}**
  (its words shorten to "Add 12" in a narrow list, never to an icon), Add to…
  (another playlist or a report; `components/plays/plays-selection-bar.tsx`),
  Label in Add clips, and ×.
- **Every way to add acts on the same plays**: the bar's Add, A, ⌘↩ in Add
  clips, the Now bar's Add (which then says "Add 12"), a row's + and its
  right-click menu all add the selection when there is one (a row's + and
  menu when that row is in it, Finder's rule), else the play on screen or
  that row. "Add all n" stays on the count line while a filter is on. The
  toast says how many went in, and how many were already there.

**A narrow list** (the column under about 370 px, a 1180 px window) keeps
each play's event name: the score column goes first (the quarter header
carries the score), the event narrows, and under about 300 px the team code
goes too (`PlayRowCells`). **The moment chips** and every event chip row
scroll sideways and fade where more chips wait; under the pointer a ‹ or ›
in the fade moves the row a page (`ui/scroll-row.tsx`), so a chip that ends
at the edge isn't taken for the last.

## Sync: finding what is off, and fixing it here

A game's plays are placed by the league's wall-clock stamps (`computeVideoTime`).
Three things put them in the wrong place, and each has its own answer:

1. **A play logged late.** The scorer's table types a forgotten play in at the
   next break, stamped with that moment, minutes after it happened. Its game
   clock is right. `lib/late-plays.ts` finds such plays and places them between
   the plays around them by game clock; every reader of a game's plays gets them
   placed (`lib/matches-db.ts`), with the feed's stamp kept as `loggedAt` (the
   table keeps the stamps as they came). A clock the table puts back and plays
   on from looks the same at first and is told apart by the entries after it.
   Checked against 83 cached feeds with the whole feed as reference: 26 found,
   none wrong, 10 short ones left where they were. The list marks them, and the
   Now bar says "Logged late".
2. **A stretch that is off.** The tip-off was set wrong, the video skips a
   break, or it jumps where the livestream dropped. Everything from some
   point on is off by the same amount.
3. **One play off on its own**, a second or two: logged a moment late.

**Parts and checks** (`lib/sync-check.ts`). The game is placed in stretches:
each quarter from its start, and inside a quarter from each cut. Within a
stretch every play is off by the same amount or by none, so one play seen in
the right place near the end of a stretch says the stretch is right. That
play is a check (`SyncPoint.checks`, with where it was when it was confirmed:
a check holds only while the sync still has the play there, so a tip-off moved
in Details or a save from an older desktop unchecks what it moved). While a
play is being checked or fixed the timeline has one more row, which draws the
parts (out of the way the rest of the time: the footage gives it its 16 px): dotted until checked, then a green line
with a tick where the checked play is; a cut breaks the row. The row's line
under the pointer says which part it is and whether it is checked, and a
click on an unchecked part checks it. On a break it says what the fix there
did, as a move ("Plays after this were moved 8 s later in the video",
`cutShiftSeconds`: the cut's own moment against where the sync before it had
that moment); "8 s later" alone read as the plays running late.

The control at the end of the line under the track names what is left: "Check sync" before anything
is checked, the part itself when one is left ("Check sync · Q1 to 6:14"),
else how many parts ("Check sync · 3 parts left"), and on hover what a part
is. The first play a check asks about says what a check is: one play from
each part, and nothing moves unless one is off. The game is placed by its
sync whether or not it is checked; a check only says someone has seen it.

**Fixes** (`sync-fixes-menu.tsx`, beside Check sync for a game that has any)
lists the cuts and the plays placed on their own (`syncFixes`), each with what
it did, and takes one back with the × at its end (the row itself does
nothing: a click on it was not read as removing), or all: the plays follow the sync before it again
(`withoutFix`, `withoutFixes`), with the toast's Undo and no confirmation. A
play placed on its own also has "Put back with the others" in its row's menu.
A fix that moved a whole quarter changed that quarter's sync and isn't listed:
Details sets it again.

**Check sync** (the control under the track, or a part of the row while a check is on) asks about
each unchecked part in turn, with its last made basket: the play's clip plays
(6 s before to 4 s after), and over the footage the app's own score turns to
the play's score, and lights up, at the moment the sync has the play at
(`sync-cue.tsx`). Looks right saves a check and moves on.

Checking and fixing is a mode, and reads as one (NN/g on mode slips: a strong
signal, the mode named, the way out in view; Apple's modal tasks end in Done).
While it lasts (`game-sync-bar.tsx`):
- **A panel over the footage**, tinted in the accent and in the Now bar's
  stead: the mode's name ("Checking sync", "Checking the jumps", "Finding where
  it starts", "Fixing sync"), the step ("Check 1 of 2 · Q1"), the score change,
  the answers (Skip, It's off, Looks right), and **Done**, which leaves the mode
  from any step and keeps what was answered. Its second line has the play in a
  sentence and then what to do, in full (two lines are kept for it, so the
  footage doesn't move as the words change), with Replay and Try another play.
  In a column under 600 px the step and Done move to that line.
- **A frame round the player's column**, which fades in with the mode.
- **The list stands back** (inert, dimmed) with "Paused while you check the
  sync" over it.
The panel takes 52 px more than the Now bar did, so the footage is that much
smaller while it shows.

**Fix sync** (the Now bar, a row's menu, or It's off): the video stops where
the sync has the play, and a close-up of the video around it takes the
timeline's place (`sync-find-strip.tsx`: a minute and a half, the play on the
playhead, the plays after it riding along with their scores, a ring where the
play was and how far it has come). The coach scrubs to the moment (the arrow
keys step a second here) and sets it. Then the app proposes how far the move
reaches (`suggestedScope`): under 3 s, or a play logged late, that play alone
("Only this play": `SyncPoint.playTimes`, on the game, so every playlist and
every clip of the play follows; the playlist editor's "Only this clip" stays a
clip offset); else the play and the ones after it, up to the next checked
play, which is held where it is with everything after it, and up to the next
quarter or cut placed on its own (`planFix`). The bar says how many plays move
and from where to where; the other choice is one button away. Every move has
its toast and Undo, and shared clips are cut again as after any sync change
(`afterSyncChange`). A save that only records a check moves nothing and
touches no shipped clip.

**Where it starts.** A fix from a play leaves the plays before it as they
were, and they may be off too. After the move the app narrows it down by
looking at earlier plays (`NarrowGap`, `gapCandidate`): first the stretch's
first basket, then the basket halfway between the last play seen right and the
cut, and when no basket is left between the two, the missed shots, turnovers
and fouls there. Looks right: the shift starts after that play, which becomes
a check. It's off: the video goes to where the same shift would put the play;
when it is there (within 1.5 s) the cut moves back to that play, and when it
isn't the coach scrubs to it, and it becomes a fix of its own, with a gap on
either side (`narrowFound`). A stretch whose first basket has the shift too
was off as a whole: the cut goes and the stretch moves from its start, which
is the tip-off or the quarter's own sync (`narrowClose`). What the looks work
out is saved once, at the end or on Stop here. From Check sync this follows on
its own; after a fix from the Now bar it is offered ("Check earlier plays").
Run on the game the first coach reported (three jumps in the video, a
quarter's sync 12 s off, six late entries), with every answer truthful: 170 of
369 plays more than 2 s off before, none after, in 19 looks and 4 searches.

**Keys while a play is checked or found**: Return is the bar's main button,
Escape steps back out (a question ends the check, a search goes back to its
question or to watching), R replays the clip; Space, the arrows and J K L move
the footage as ever; the keys that would leave the play rest.

`use-game-sync.ts` is the host: the mode, the video, the saves, analytics
(`sync_check_started`, `sync_check_answered`, `sync_check_finished`, and
`sync_fix_opened` / `sync_fix_applied` / `sync_fix_undone` with `surface:
game_view`). Headless: `W-game-sync` (the sample game read as two quarters
with one late entry, every save answered in the browser).

Not built yet: finding the jumps in the picture when a video is linked
(ffmpeg's scene filter finds them in about a minute and a half for a whole
game), which would start each part at a jump instead of asking the coach to
narrow it down, and reading the video's own scoreboard to check a part
without the coach. The quarter guide in Details is still the way to place the
quarters of a video that skips the breaks when their plays fall outside the
video.

## When the tip-off isn't in the video

A game is placed on the wall clock, so any play seen in the footage places it
as well as the tip-off does (`packages/shared/lib/sync-anchor.ts`). Found on a
coach's game (Basketettan Dam, 2026-11-22): the replay's score graphic has no
clock, the stream shows the warm-up and then jumps into the game 85 s in, and
the tip-off was lost in the jump. The detector took the first frame of play
after the jump for the tip-off (24 s out), and the coach tried three times
before the clips lined up. Of 33 detections in 60 days, 7 said the recording
starts after the tip-off.

- **The first basket you can see** (`components/first-basket.tsx`): the
  tip-off step, in the import and on Details, has "Tip-off not in the video?"
  beside its set button, where the coach decides (and "Use the tip-off" in the
  same place to go back), and the suggestion offers "Use a basket instead"
  when it finds the recording starts late or finds nothing. The picker then
  sets a basket ("Set a basket you can see"): under the set row, where the
  click was, grows "Find one of these baskets in the video and set it",
  the first quarter's made baskets from the field in order (`q1Baskets`,
  plays logged late left out), each with its score, its player, its clock and
  how long after the tip-off it came, ‹ › to step through them. The first one
  in the footage is the one to use. The tip-off is that much before
  it (`tipoffFromBasket`), before the recording if need be (a negative sync).
- **The detector lines the graphic up with the feed** (`tipoff-detect.ts`,
  signal 5): given how long after the tip-off the feed has the first points
  (`firstScoreAfterS`), the moment a clockless graphic leaves 0-0 (read twice a
  second) says roughly where the game starts. Only roughly: the graphic is
  typed in by hand, and on the replay measured it ran 3–18 s behind the feed.
  So the suggestion offers "Set a basket", the picker looks for one from 15 s
  before the graphic's estimate, and the estimate is never offered as a tip-off
  or saved as a shared hint (a wrong hint from an earlier import put the
  picker 16 s out on the same replay). Play seen starting on a hard cut (`find_cuts`,
  ffmpeg's scene score, a fraction of a second for the first minutes) is a jump
  into the game, not the tip-off, and is reported as a late start.
- **Where the game's footage starts** (`SyncPoint.footageStart`): setting the
  first basket also looks for a hard cut between the tip-off and the basket
  (`footageStartFromCuts`). Before it the recording shows something else, so
  the plays the sync puts there are "Not in the video" like plays before the
  recording: grey in the list, no clip, never asked about by Check sync. The
  banner says "The start of the game isn't in the video". It is the
  first entry in the Fixes menu ("Game footage starts at 1:25 · 4 plays not in
  the video"), with its ×. A re-import onto the same video keeps it.
- Not done: other surfaces (Add clips, the editor, players' apps) still clip a
  play before the footage start from the warm-up, as before; drops inside the
  game (this replay has two more) are left to Fix sync.

## Jumps in the video

A replay whose stream dropped is joined back on with a hard cut: the play in
between is lost, and every later play is off by as much until a fix places
them again. On a coach's game (Basketettan Dam, 2026-11-22) the replay jumped
at 1:25, 6:26 and 41:11.

- **Finding the cuts** (`apps/desktop/src/lib/video-cut-scan.ts`): after an
  import, when a game opens in the game view, and when the app starts with a
  search left unfinished, the recording is looked up by its fingerprint among
  the scans coaches have shared (`video_cut_scans`, migration
  20261125100000; RPCs `find_video_cut_scans`, `save_video_cut_scan`). One
  nobody has searched is read here with ffmpeg's scene score (`find_cuts`,
  two threads), fifteen minutes at a time, one recording at a time; the
  progress is kept on this computer (`scoutable_cut_scan:<fingerprint>`,
  `scoutable_cut_scans_pending`), so a quit loses at most fifteen minutes of
  work and the next start picks it up. A finished search is shared. Nothing
  waits on it: about 1.5 minutes for a 2.5-hour game. Only the fingerprint and
  the cut times leave the machine.
- **Which cuts are jumps** (`packages/shared/lib/video-jumps.ts`): measured
  on nine downloaded games, a dropped stream is a cut on its own and a
  production's graphics in a break a run of cuts a few seconds apart. A jump
  is a cut with no other within 30 s (cuts under 2 s apart count as one: a
  stream joined back on can flash through a frame or two, measured on Älmhult
  Beasts P16 vs Södertälje), inside a quarter's play by the sync
  (not before the tip-off, in a break or after the final play), after where
  the game's footage starts.
- **Dropouts aren't jumps** (`isDropout`, `withoutDropouts`): a broadcast that
  goes black for a moment and comes back to the same picture has lost nothing
  (Uppsala–Central, 2026-12-05: 0.7 s of black during a stoppage, the clock on
  2:23 before and after), where a stream joined back on cuts straight to
  another moment (Lidingö–Aros: another camera spot, the clock 6:04 → 4:11).
  Each lone cut is looked at once found, by small grey thumbnails from half a
  second before it to three seconds after; one that went dark and came back to
  the picture before it is left out of the cuts that are kept and shared (the
  desktop's search in `video-cut-scan.ts`, the cloud-games job in
  `scripts/cloud-games/cuts.ts`). Scans shared before 2026-12-11 weren't
  looked at this way.
- **The warning** (`jumpsWarning`): "The video has 2 jumps, at 1:25 and
  6:26. Plays after a jump may be off." with **Check the jumps**, while a
  jump is unanswered. A jump is answered by a fix within 30 s of it or a play
  after it seen in the right place. Each jump is named by where it is in the
  video file (`VideoJump.at`, h:mm:ss past the hour), so a coach can scrub
  there; Check the jumps' label names it the same way ("Jump 1 of 2 ·
  1:12:34"). Not by game clock: until a jump is fixed, the play the sync puts
  at it is where that moment would be without the jump (reported
  2026-12-11).
- **Check the jumps** asks about a made basket at least 45 s after each jump
  (the plays just after it may be in what was lost), as Check sync does:
  Looks right saves a check; It's off finds the basket ("After the jump",
  likely earlier by what the jump left out), and The play is here saves the fix
  at once, starting at the jump itself (`syncFromJump`, `SyncCut.jump`): no
  scope to choose and nothing to narrow down, since the jump is known to the
  frame. The plays the old sync put after the jump that came before the new
  sync starts were lost: they read "Missing at a jump in the video" (reach
  "lost") and are not asked about. The toast says how many plays moved and
  how many were lost, with Undo.
- Not done: the editor, Add clips and the players' apps don't read lost
  plays yet.

## The Games page (`apps/desktop/src/pages/matches.tsx`)

The library of the coach's games in the space, read before any is opened.

- **The latest game** (`components/latest-game-card.tsx`): the newest game in
  the list, with the filters on, is the page's one picture (the web's design
  test, docs/web-design-system.md): a real frame from its video (metadata only,
  90 s after the tip-off; the crests on a quiet fill until it draws), both
  crests, the score large, one meta line (Won or Lost for the space's team, the
  day, the league, the plays, a cloud) and its status, and Open game. Not
  repeated in the list; hidden while searching.
- **Rows** (`components/match-row.tsx`): a fixture list on the page, by month,
  no cards: the day, the home team's name and crest, the score in the middle
  (the winner's figure in ink, `vs` without one), the away team's crest and
  name, the league (only when the list holds more than one), W or L for the
  space's team's games, a cloud where the video plays from the cloud, and the
  status. Crests come from the league catalogue by the names the games were
  imported with (`packages/shared/lib/team-crests.ts`: the game's league
  first, another league's only when every match wears the same crest); a team
  without one gets a quiet circle, never initials (`components/crest.tsx`).
  The space's team is in semibold. A narrow window drops League, then the
  status's words.
- **The status** says something only when something is wrong or left to do,
  worst first, the rest in its tooltip (`gameIssues`): Video not found / No
  access to video (red: it can't play), Video jumps, Quarters overlap, Video
  ends early (amber: plays may be in the wrong place; the same readings as the
  game view's banners), Not synced and No video (grey notes). "Needs attention"
  counts and filters the red and amber ones. **Stats incomplete** / **Stats
  updated** (amber, whatever the video, after a video that can't play) come from
  the league's stats, not the video; see "The league's stats" below.
- **Filters** (`components/games-filter-bar.tsx`, the plays lists' Filter
  menu and tokens): whose games (all, the space's team's, other teams', by
  name with `sameTeam`; only where the space has a team), League, Season and
  Video (cloud or on this computer), each only where the library has more than
  one value. Kept per person and space on this computer
  (`scoutable_games_filter:<user>:<space>`).
- **What is kept, where** (each saved once, read with the rows, so the page
  draws it all on its first frame):
  - the **final score**, `matches.final_score` (migration 20261211110000,
    which filled it in for every game imported before), the same for every
    coach with the game: written with the game (import, cloud ingest);
  - a **cloud copy's length and cuts**, once per video for every coach who
    has it (`cloud_game_videos.duration_s`, `.cuts`; RPC `cloud_video_facts`,
    the caller's own cloud games only; `lib/cloud-video-facts.ts`). A local
    file's come from the webview's metadata and a search finished on this
    computer (`localCuts`, found by a path-to-fingerprint index). Nothing
    reads a video's frames for them;
  - the **readings** (`packages/shared/lib/library-summary.ts`,
    `matches.library_summary`, migration 20261211100000): jumps left,
    quarters overlapping, plays past the end, per coach, since each has a
    sync of their own, for one video and one sync (`key`).
- **When the readings are kept** (`lib/library-summary-keep.ts`,
  `keepGameReadings`, which saves only what differs): when a sync is saved
  (`updateSyncPoint`: Details, the game view's fixes, a playlist's fix), at an
  import, when a file's cut search finishes (`watchCutSearches`), from the game
  view (`useKeepLibrarySummary`), and by the cloud-games job for every coach
  whose sync is still the job's own. The Games page's own check
  (`lib/use-library-check.ts`) is a fallback for games no desktop has kept or
  whose sync a desktop without this code changed (`needsCheck`), and for cloud
  games kept before their copy's cuts were on record: once per game, four
  games' plays to a query, a cloud copy's facts in one call. What arrives while
  the page is open fades in (`reading-in`, none under reduced motion).
  Released desktops never write these columns.

## The league's stats (`packages/shared/lib/feed-check.ts`, `lib/use-stats-check.ts`)

When the scorer's table loses its stats program, the Genius feed stops part-way
(Norrort–Fryshuset, Superettan 2026-12-13: nothing after Q2 2:14), misses a
stretch, or ends on a score that isn't the official one. The app can't mend
that; it says so, for every coach with the game, whatever the video.

- **The check** (`checkGeniusFeed`, pure, tested): on the raw actions against
  the fixture's official `scoreString`. `ends_early` (the last period has no
  end row, ends before Q4, or regulation ends tied), `score_mismatch`,
  `missing_period` (a regulation period without plays), `clock_gap` (180 s of
  a period's game clock or more without a row, substitutions aside; read by
  clock, so late entries don't make gaps). Checked on the 228 cached staging
  feeds 2026-12-13: none flagged; the widest real gap was 139 s.
- **The genius function** runs it on every `match` answer (`feedCheck`, no
  quota) and fetches a cached feed that fails it again: 30 minutes apart at
  most for 12 hours after the game, then 6 hours apart, until the game is 14
  days old (`FEED_RECHECK_*`; ~240 Warehouse calls at worst for a feed that
  never passes). Tables often finish or mend a feed afterwards, and before
  this the first import's copy was kept for good.
- **The copy's check** (`matches.stats_check`, migration 20261220100000,
  written through `saveGameReadings`, so a database without the column takes
  the import): saved at an import, and by the game view (`useStatsCheck`), which
  asks the function once per run about a copy never checked or whose stats
  failed. `copyStatsCheck` adds `outdated` when the feed now has plays the copy
  lacks. A copy whose check passed is never asked again.
- **What the coach sees**: the Games page's status (above); the import's
  "plays ready" line gets an amber line saying where the stats stop; the game
  view's banner (above its others, footage or not) says the same, or, for an
  outdated copy, offers **Update game** (`refreshGameStats`: the plays again,
  in place by event id, the new check kept; video, sync, marks and clips are
  untouched), then the page reads the game afresh.
- **Another coach's copy.** A coach or admin can open a game of the same space
  from a playlist another coach shared (my-playlists' game link reads every
  game the clips come from, not only the coach's own; `StoredMatch.ownerId` is
  `matches.user_id`). Its banner warns the same, but Update game is the
  importer's ("The coach who imported it can update it"), and nothing is
  written to it. A sync fixed there used to look saved while RLS kept the
  update away: `updateSyncPoint` now reads back the row and throws
  `NotOwnGameError`, and the game view and Details say whose game it is.

## Collecting (`use-collect.ts`, `collect-control.tsx`)

`useCollect` takes a `CollectScope` (the games, where the target is
remembered, the editor's way back, the surface): here one game, remembered per
game; a team's Plays view (`docs/teams.md`, "Plays") passes the team's games.
`useClipLabels` likewise takes several games.

- **One target playlist, chosen once** and remembered per game on this device
  (`lib/prefs.ts`). With none chosen, the first add opens the picker from the
  control that was pressed; the choice sets the target and adds the play.
  Its field reads "Search or create…", as in the editor's picker: a typed
  name that no playlist has is offered as Create "name". There is no
  ready-made name in it, so that row isn't read as the only way to create.
- **Every clip is a play.** An add is `appendClips` on one promise chain per
  playlist, so quick adds get increasing positions. Undo and removing through
  the row's check are `writePlaylistItems`, and only for clips added on this
  visit: a clip that was already in the playlist may carry notes and trims.
  "Add all n" appears only while a filter or a moment is on, on the count line
  over the list (`components/plays/plays-count-line.tsx`, the same line Teams'
  Plays, Add clips and the editor have): always "430 plays", "24 of 430
  plays" and Clear filters while the list is narrowed.
- **Any playlist, once**: a row's menu (right-click) adds the play to the
  target or, under "Add to another playlist", to any other playlist or a new
  one named after the game. The target doesn't change. The menu is one
  `ContextMenu` around the list (`game-play-menu.tsx`), not one per row, so
  adding doesn't redraw every row; markers and headers have none.
- **Into a report** (docs/scouting-reports.md, "The report's clips"): a
  report's own clips (`kind = 'report'`) are a group of their own in the
  target picker ("Playlists", then "Reports") and in the selection's Add to.
  A report as the target adds as any target does, each clip going to its
  player's section (else Their actions), and "Open report" opens it on its
  page. The row menu's **Add to report ▸ AIK · Sat 28 Nov ▸ Keys** puts the
  plays in one section: "Sorted by player" first, then the sections in
  reading order (`reportClipTargets`, read from the draft when that submenu
  opens; hidden ones say so). The clips go in as any add, then
  `patchDraft` (`components/report/use-report-draft.ts`) places them, after
  any save running for that report and on the copy this session holds, so it
  never writes over an edit the report hasn't saved. A play the report has in
  another section moves there. The toast names the section, and its Undo
  takes the clips out of the report again.
- **A playlist players already have**: the add is the same write, and the
  clips go out by themselves, with no Send to remember. Each add to a shared
  playlist schedules its send (`packages/shared/lib/ship-scheduler.ts`, one
  scheduler for the app in `apps/desktop/src/lib/background-ship.ts`): 30 s
  after the last add (`SHIP_IDLE_MS`), at once when the target changes, and
  at once when the game is left (another tab or page). A quiet spell, not
  every add, because each clip is cut with x264 on this computer while the
  coach is watching; it also leaves an Undo time to take a clip back before
  it is sent, since the send reads what the server holds when it runs. One
  send per playlist at a time; adds during it go in the next. The cut and
  upload are the editor's own path (`apps/desktop/src/lib/ship-clips.ts`):
  the writes still out land first, the footage and plays of other games in
  the playlist are read, and a failure is said as the editor says it.
  Signing out drops whatever waits. Every game in the playlist is read when
  the send runs, so a sync fixed meanwhile is the one the clips are cut
  with, and a sync change (`lib/sync-change.ts`) waits for a send still
  running before it re-cuts. Clips no cut here can make (their game isn't
  synced, its video isn't on this computer, the play couldn't be read) are
  said in a toast with what to do, and the send counts as failed
  (`unsendableClips` in `packages/shared/lib/held-clips.ts`). The files a
  send put up reach every copy on screen (`onUploaded`): another game
  view's too, so a tab switch mid-send never cuts them twice.
- **Quiet unless the coach is needed** (`packages/shared/lib/ship-pill.ts`,
  the Apple-design rule that status takes little room and only warnings and
  errors ask for attention). Clips waiting for the quiet spell show nothing:
  the first add to a shared playlist says once "Players get new clips
  automatically." A send in progress is a 12 px ring on the "Adding to"
  count, filling as clips go up, its words in a tooltip ("Sending 2 of 3
  clips to players"); for another playlist (after a switch) the same ring
  stands beside the control, its tooltip naming that playlist. A send that
  works says nothing (`quiet` in `shipPlaylistClips`). Clips that didn't go,
  or were left from an earlier visit (the app closed, a failure), show "n
  not sent" in the warning color; its popover lists the playlists, each with
  "Send again". They are never sent by themselves: a missing video would
  otherwise fail again on every visit. They are counted per shared playlist
  from the clips players don't have yet (`heldForPlayers` in
  `packages/shared/lib/playlist-sharing.ts`: the target's, and any shared
  playlist holding one of this game's clips without a file). A failure is
  said in a toast wherever the coach is.
- **The editor waits for it**: a ship the editor arms for a playlist the
  game view is sending waits until that send ends, and the files it put up
  are patched into the editor's copy (`onUploaded`), so nothing is cut
  twice. "Open playlist" opens the target in the editor whenever there is
  one, and hands it the way back (`state.from`, the "‹ {game}" button in
  the editor's toolbar; so does Details' "Build a playlist"). Players'
  feeds skip clips with no uploaded file, so they see a clip once it is
  sent.
- Labels are independent of collecting: label now, build later through the
  label filter in Add clips.

## Labelling

A coach going through a game reaches for the same few labels again and again,
so the label picker (`components/labels/LabelPickerPopover.tsx`, the same one
the editor and Add clips use) is built for repeating:

- **The labels used last are repeated at the top** ("Recent", up to four, most
  recent first) over "All labels", the whole vocabulary in alphabetical order.
  They are copies: every label stays where it always is. The order is read
  when the picker opens and holds while it is open, so no row moves under the
  pointer. The rule is `packages/shared/lib/label-order.ts`; what was used is
  kept per device (`lib/recent-labels.ts`), and a label counts as used when
  the picker closes with it still on.
- **Enter starts at the label used last**, so "the same label again" is G,
  Enter. Typing narrows the list and Enter takes the best match (a name that
  starts with it, then a word that does, then anywhere); the arrows move
  through it. Enter closes the picker, a click leaves it open for a second
  label. A new label is made only from the "Create" row, which Enter reaches
  by itself when nothing matches.
- **The same label again without the picker**: ⇧G, or the button beside
  Label in the Now bar (the label's colour and the key; its name too when the
  bar is wide enough). It only ever puts the label on, and says so in a toast
  with Undo.
- **The footage holds while a label is chosen** and carries on when the picker
  closes, and the Now bar's picker stays on the play it was opened for. Both
  are the game view's, not the picker's.

### A key per label

For a coach who tags with three or four labels at once, each of them is one
press away: a label can have a key, 1 to 9, and Option (Alt on Windows) with
that digit puts it on the clip on screen, or takes it off, with nothing
opened and the footage playing on.

- **The coach chooses the keys** in the label picker: a label's row carries
  its key, and on the label's own row that is the control that sets it, from
  a list of the nine keys and who has each. Nothing assigns or moves a key by
  itself. One label has one key and one key has one label, so a key given to
  another label moves, and a toast names the label that lost it.
- **A press toggles**, as a click on the label in the picker does, and says
  what it did in a toast with Undo. Undo names the clip the key was pressed
  on: in the game view another play may be on screen by then. A label put on
  this way counts as used, so Recent and ⇧G follow it. A key no label has
  says so, and where a key is given.
- **Where**: the game view (the play on screen), Teams' Plays (the
  selection, else the play on screen), the editor (the selected
  clips, else the clip on screen) and Add clips (the clip that is playing;
  the ticks are what will be added, so they are left to "Apply label"). Keys
  are off while a field has the keyboard, as all the app's keys are, so the
  characters Option types (@ and $ on a Swedish layout) still type.
- **Holding Option** for a moment in the game view and Teams' Plays shows
  which key is which label over the corner of the stage (`game-label-keys.tsx`),
  with a check on the labels the play on screen has.
- **One hook for both pages**: the game view and Teams' Plays answer ⌥1–⌥9,
  ⇧G and a held Option through `usePlayLabelKeys`
  (`components/plays/use-play-label-keys.ts`), so the toasts, Undo and the
  last label are the same on both. On several plays, a key that puts a label
  on changes only the plays that lack it, and Undo takes it off those alone.
- **Option with a digit** because nothing else is free: the digits alone are
  the quarters here and the arrow kinds while drawing, ⌘1–⌘6 are the Go menu,
  Control with a digit switches desktops on a Mac, and the letters are the
  player's. By the key's place (`KeyboardEvent.code`), not its character.
  AltGr reports as Control with Alt and is left alone.
- **Kept with the account**: `labels.hotkey` (smallint 1–9, nullable, one
  label per key in a coach's vocabulary by a partial unique index; migration
  `20261111110000_label_hotkeys.sql`, probe `supabase/tests/label_hotkeys.sh`).
  A key is set through `set_label_hotkey`, which takes it from the label that
  had it in the same step. The rule is `packages/shared/lib/label-keys.ts`.
  `listLabels` reads a database the migration hasn't reached without keys,
  and setting one there fails with a toast; `move_to_club` recreates labels by
  name and colour, so a label arrives in a club without a key.

Why it is shaped this way (looked up 2026-11-11):

- *Copies on top of an unchanged list.* Menus that reorder themselves by use
  were slower and disliked (Mitchell & Shneiderman 1989); a split menu with at
  most four frequent items on top was faster (Sears & Shneiderman 1994); and
  what makes the split work is that it duplicates rather than moves, leaving
  the familiar list alone (Gajos et al., AVI 2006). In Findlater & McGrenere
  (CHI 2004) a static split beat an adaptive one and most people preferred
  choosing the top items themselves, which is the case for label keys below.
- *One key for the last code.* The research coding tools all have it:
  ATLAS.ti's Quick Coding (⌘L), MAXQDA's code with the last used code, NVivo's
  quick coding bar and its list of recent nodes. Dovetail puts recent tags at
  the top of its tag menu.
- *Hold the footage.* Frame.io pauses when a comment is started and plays on
  when it is sent.
- *Enter takes the highlighted match* is the W3C combobox pattern.

- *A key per label.* Every sports tagging tool gives each code its own key
  (Hudl Sportscode's code window, Nacsport and Catapult's tag templates,
  LongoMatch's dashboard). The shape here is the one the tools with a small
  fixed set share: the person assigns the keys (MAXQDA, Lightroom, Things),
  there are nine (MAXQDA's code shortcuts, Lightroom's keyword set on ⌥1–9;
  Finder has seven), a press toggles (Lightroom, Finder, Things), a key has
  one label (MAXQDA overwrites, LongoMatch refuses a key in use; BORIS lets
  keys be shared and then has to stop and ask), and the key is shown where
  the label is (Sportscode on hover, Lightroom while Option is held; Nielsen
  Norman: beside the command, and never the only way).

Not built: a key for a label in the picker while its search field has the
keyboard (Option types characters there), the key legend outside the game
view, and more than nine keys.

Analytics events are in `packages/shared/types/analytics.ts` (`game_view_*`,
`collect_*`, `game_marks_filled`, `label_picked`, `label_key_set`).

## Stats (`apps/desktop/src/components/game/stats/`)

The game as numbers, for a coach reviewing it or scouting an opponent from
it. Built 2026-11-20; design and plan in
`docs/superpowers/specs/2026-11-20-game-stats-design.md` and
`docs/superpowers/plans/2026-11-20-game-stats.md`. The research behind it:
coaches use numbers to choose which video to watch, the tools they compare us
with (Hudl, Synergy) open clips from a stat, and one game is a small sample.

- **Everything is counted from the stored plays** (`game-box.ts`,
  `game-shots.ts`, `game-lineups.ts` in `packages/shared/lib`, pure, tested),
  so it draws at once, works offline and without video, and **a number always
  equals the plays it opens**: every cell carries its event ids. Only minutes
  and plus-minus come from the league's box score (`use-game-box-score.ts`,
  through the stats-card loader); without it they are counted from the fives
  on the plays (`stints`), and without fives they aren't shown. The season
  columns are the league's season page, the one stats cards read.
- **Sections, in reading order**: Score (by quarter, the lead graph with its
  runs, largest leads, lead changes and ties); Why it went that way (points
  per possession and the four factors as paired bars, home left; the better
  side in the heavier weight, never a colour; then points from the paint,
  second chance, fast break, turnovers and bench); Lineups (moved up here
  on 2026-12-10, coaches' favourite: see below); Players (both teams, home
  first; starters then bench; Game | Season); Shots (a half court per team,
  basket at the top, a dot per field goal, made filled, missed a ring; at
  the rim (within 2 m of the basket), mid-range and threes as makes of
  attempts; one player at a time).
- **Lineups** (`lineups-section.tsx`, `lineup-parts.tsx`, `gameLineups`): a
  card per team, home first, full width; every five of at least two minutes,
  longest first, eight before "Show all". A row: faces (only when someone in
  the game has a roster photo), shirt numbers and family names, a strip of
  the game's quarters (and overtimes) with the five's stretches in ink, its
  minutes, the score while it was on ("19–12") and the change. "Started" on
  the five of the first play, "Closed" on the five that played most of the
  last five minutes of the fourth and overtime. The whole row opens every
  play the five was listed on. Possessions are counted per five with the box
  score's one formula (`possessionsOf`, `playPossessionInputs`), so a team's
  fives add up to its box score; a game shows no rating.
- **Small-sample honesty**: one player's shooting is makes of attempts, never
  a percentage; a season 3P% needs `LEADER_MIN_3PA` attempts; one game's
  lineups are described (time, score, change), not rated (Leonard took the
  footnote that said so off on 2026-11-20); the team page rates a season's
  fives per 100 possessions from a minimum (docs/teams.md, "Lineups").
- **From a number to its plays**: `GameFilters.picked` (`game-list.ts`) is a
  named set of event ids; `keepPlay` keeps only those, combined with any other
  filter. A click hands the Game view the set and its first play in the same
  state update that flips the view (`openPlays` in `pages/game.tsx`): the URL
  lands a moment later, after the Game view has read what it opens with. The
  footage plays at once from the first play (`autoPlay`; the click was the
  ask to watch); a reload or a link to a play opens paused. The
  router state keeps the set for a reload. The Game view shows it as one pill
  in the filtered row, cleared on its own. A single shot opens as a link to a
  play, with no filter. Quarter figures open that team's baskets in the
  quarter; a run opens every play of its stretch; MIN and +/- open the plays
  while the player was on the floor.
- **Kept for the visit**: the page's scroll and Game | Season
  (`GameViewMemory.stats`), written when the view leaves (a scroll event while
  the page comes down must not count), restored on mount and again a frame
  later (WebKit lays the page out once more).
- **Older games get less**: games imported before September 2026 have no shot
  positions and no fives, so Shots and Lineups say so in one line each, bench
  points are left out and starters fall back to points order. A column a
  source doesn't record (Profixio: no misses, rebounds or assists) is dropped,
  and a source with no misses gets no possessions or four factors (one line
  says why), since FGA would equal FGM. A points-from figure no play in the
  game is marked for is left out rather than shown as 0–0. The player rows'
  rules (box-score-only players, the fallbacks for minutes and +/-) are pure
  and tested in `game-players.ts`.
- **Which view a game opens on is unchanged**: Game when its video plays here
  and it is synced, else Details. `?view=stats` names Stats.
- **At the rim is 2 m** (`RIM_RADIUS_M`), read off staging's 36 Genius games
  and 3,094 twos on 2026-11-20: inside 2 m half to two thirds went in and
  about 80 % were lay-ups, dunks or tip-ins; from 2 m out about a third went
  in, mostly jump shots. The feed's own areas weren't used: its `inthepaint`
  (median 1.8 m) and `underbasket` (0.8 m) overlap too much to tell apart, and
  Leonard found a separate Paint zone hardly differed from the rim. The same
  look found exactly five a side on 16,396 of 16,422 plays with fives.
- **Season context** (part 2, built 2026-11-20; design and plan in
  `docs/superpowers/specs/2026-11-20-season-context-design.md` and
  `docs/superpowers/plans/2026-11-20-season-context.md`): on a Genius game,
  each factor bar carries a 2 px line at the team's season, and a caption
  ("usually 52% · 4th") appears under tonight's number only for a real gap;
  each team's place in today's table sits under the score ("5th · 7–5 ·
  won 4"), and a points-from figure's hover adds "usually 38 a game". The
  season is the team's **other regular-season games**, summed from Genius's
  per-game team rows and put through the same formula as tonight
  (`factorsOf` in `game-box.ts`; Genius's own ratios and possessions are
  never read). A gap is real with at least 4 other games and
  `|tonight − season| ≥ GAP_SWINGS (1.5) × swing`, the league's typical
  single-game swing (`season-context.ts`; about two captions a game on SBL
  Herr 2026/27). Ranks: 1 = best, lowest first for turnover rate, ties shared,
  and counted within the team's group (the standings' `poolNumber`: Basketettan
  is played as Norra and Södra), so "4th of 14" is among the teams it plays;
  the swing stays competition-wide.
  The bars use a **fixed scale per factor** (`FACTOR_SCALE`: PPP 1.6, eFG
  75%, TO 35%, OREB 60%, FT rate 0.7), so a mark always has a place and bars
  compare across games. Data: the `genius` function's `season` action
  (`season-payload.ts`, cached 12 h per competition in
  `genius_season_cache`, stale served on failure; fetched only when a coach
  opens Stats), read by `use-season-context.ts` (30 min in memory). Without
  it the view is as before; only an upstream failure adds "Season numbers
  aren't available right now." Genius's rebound counts match our plays'
  (team rebounds in, dead-ball rebounds out; checked on staging game
  2851767). Sentences live in `season-copy.ts`. A finished season (every
  fixture played) stays cached 30 days. **Rollout order**: the
  `genius_season_cache` migration, then the `genius` function, then the
  desktop release; a function without the table fails rather than spend
  quota on every open, and a desktop facing an older function (it answers
  `unknown_action`) shows the view without the season and no failure line.
- **Analytics**: `game_stats_viewed` (entry, has_shots, has_lineups,
  minutes_source, season, season_gaps), `game_stats_plays_opened` (kind, stat, plays),
  `game_stats_season_shown`; `game_view_filtered` gains `picked`.
- **Spec**: `headless/specs/O-game-stats.spec.ts`.

## The coach's own clips

A clip of any stretch of the game, not tied to a play (docs/custom-clips.md,
behind `customClipsEnabled()`, off in release builds). **C** or the Now bar's
Clip proposes the whole possession around the play on screen
(`possessionAround`), I and O set an edge at the playhead, X takes the play's
own clip, and a play's menu has "Clip whole possession". The composer takes the
Now bar's and the timeline's place: the clip with 30 s on each side, handles
that snap to plays, labels and Who on its bar, Return saves, A saves and adds.
Saved clips are rows among the plays in time order (Kind is Your clips lists
them alone), with Edit (E), Label (G), Add (A) and Delete with Undo.

## Not built

"Show in game"
from an editor clip (the view already accepts `?play=`); substitution rows; an
opponent page across games (part 3 of the Stats design); the footage
from a game's cloud copy. The web game view on `feat/cloud-game-videos` can
reuse the shared modules after the merge.
