# Desktop design audit: Apple's fluid-interface principles applied to Scoutable

Date: 2026-10-08 (audit), 2026-10-09 (redesign complete). Branch: `design/apple-redesign` (cut from `main` at 0.7.0).
Audited build: Scoutable 0.7.0 (the released macOS app, identical to `main`), walked through at 1280×720 in the Courtside light theme and the default dark theme. Screenshots are kept outside the repository (they show real club and player names).

The lens is the `apple-design` skill: Apple's *Designing Fluid Interfaces*, *The Details of UI Typography*, *Designing Audio-Haptic Experiences* and *Principles of Great Design*, translated for the web. The landing site's DESIGN.md (flat, hairline-only, condensed display face, icon rail) was set aside on purpose; section 4 lists what was dropped and why.

Decisions taken before the redesign: the platform system font (SF Pro on macOS, Segoe UI on Windows); native Finder-style window chrome on macOS (traffic lights inside a translucent sidebar); follow the OS appearance by default, keeping the eight colour themes; hand-redesign the coach's daily path (shell, Home, Library, the playlists editor, Add Clips, import and tip-off), with the foundations reaching every other screen.

## 1. Summary

1. **Nothing moves like a physical object.** There are no springs; every transition is a 150 ms CSS tween. Menus cut on close, dialogs zoom from the screen centre instead of their trigger, the Share dialog jumps between three heights, the tip-off suggestion strip shifts the video every time it changes state.
2. **Nothing responds on press.** The shared `Button` has no pressed state; feedback arrives on hover and after release. The only pressed feedback in the app is `active:scale-95` on three video buttons.
3. **Direct manipulation is simulated, not real.** Clip reorder is native HTML5 drag-and-drop: the browser's ghost image, no grab offset, no live neighbour movement, a 2 px insertion line, and no rollback when the save fails. The tip-off scrubber is a native range input driven by mouse events.
4. **The editor breaks at the window's own minimum size.** At 1280×720 the clip list shows only Period, Clock and Event; Player and Team are cut off. The toolbar wraps to two or three rows depending on the Export button's label, so every control moves when a selection changes. In Theater mode the list is below the fold entirely.
5. **The video element is recreated on a layout toggle.** Split and Theater are two keyed panel groups, so switching remounts `<video>`, which silently detaches the auto-advance effects.
6. **Keys have several owners.** Space is handled by every mounted `VideoClipControls`; the editor's and the Add Clips browser's arrow-key listeners are both live while the browser is open. `F` with no playlist open puts the window into native fullscreen with nothing to show.
7. **The chrome is a web page, not a Mac window.** A title bar strip sits above a 56 px icon rail whose labels exist only as tooltips; the space header has `backdrop-blur` but nothing ever scrolls under it; the update banner overlays everything; the appearance toggle is a binary sun/moon in the navigation, and "System" is reachable only from the native menu.
8. **One colour, three meanings.** The brand amber (`--accent`) is the hover fill of ghost and outline buttons and menu items, the "live/attention" colour on stat tiles, and the warning colour. Hovering "Play Playlist" turns it amber.
9. **Three typefaces, one of them fetched from Google Fonts at runtime.** Barlow Condensed is applied to every `h1`–`h3`, including 24 dialog titles; 25 micro-labels are uppercase with wide tracking; `<title>SuperCoachAI</title>` and a Vite favicon ship in the HTML.
10. **Reduced motion is ignored** except by Sonner. A theme switch tweens about 1,500 colour transitions at once, `animate-pulse` is used as an attention signal, and smooth `scrollIntoView` is unconditional.

Severity in the tables below: **High** = felt on every session of the daily path; **Medium** = felt weekly or by a subset; **Low** = polish.

## 2. Walkthrough by screen

Paths are relative to `apps/desktop`.

### 2.1 Shell: window, sidebar, space header, banners

What it shows: a native title bar; a 56 px icon rail (104 px with a second column of space tiles when the user belongs to two or more spaces); a top strip with the space name, plan badge and import quota; a fixed update banner when an update exists; a red licence banner for clubs in grace.

| Finding | Where | Severity |
|---|---|---|
| Labels exist only as tooltips; the rail has no `aria-label`s | `src/components/app-sidebar.tsx:61-88` | High |
| The sun/moon toggle flips light/dark; "System" only in View › Appearance | `app-sidebar.tsx:246-260`, `menu-handler.tsx:123-131` | Medium |
| Sign out as a rail icon next to Settings; Add Game as a "+" in the utilities | `app-sidebar.tsx:225-298` | Medium |
| `SpaceHeader` has `bg-background/60 backdrop-blur` but sits above the scroll container; nothing scrolls under it | `space-header.tsx:83`, `root-layout.tsx:18-36` | Low |
| Update banner is `fixed top-0 z-50`, covering the title area | `UpdateChecker.tsx:83` | Medium |
| Route change fades the new page in over 120 ms; the old page unmounts instantly; scroll position resets | `root-layout.tsx:28-36` | Low |
| Window is a plain decorated window: no overlay title bar, no vibrancy, no window-state persistence | `src-tauri/tauri.conf.json:13-23` | Medium |
| `<title>SuperCoachAI</title>`, favicon `vite.svg`, Geist and Geist Mono loaded from Google Fonts | `index.html:5-10` | Low |

### 2.2 Home

Home was retired on 2026-11-21: the app opens where the coach left off, and Search leads the sidebar ([design](superpowers/specs/2026-11-21-retire-home-design.md)). New playlist moved out of the sidebar the same day: it sits in the playlist list's header beside New folder, there whether or not a playlist is open, and ⌘N works from any page. The findings below are kept for history.

What it shows: "Home" title with three buttons (Invite players, New playlist, Import game); a "NEXT UP" card; "Team engagement" tiles; a 3×2 grid of playlist cards; recent imports.

| Finding | Where | Severity |
|---|---|---|
| Three equal-weight header actions plus a hero card compete for the first glance | `src/pages/home.tsx:222-264` | Medium |
| Uppercase tracked micro-label "NEXT UP"; "SHARED" chips in uppercase | `home/next-action-hero.tsx`, `home.tsx` | Low |
| Playlist cards are a grid of cards with no hover or pressed state and no keyboard focus | `home.tsx:281-327` | Medium |
| The amber tile ("players haven't finished") is the same amber as button hover | `home/team-engagement.tsx` | Low |

### 2.3 Library

What it shows: "Library" with a subtitle, a full-width search field, a bordered list of games (title, teams, date, clip count, Synced).

| Finding | Where | Severity |
|---|---|---|
| Rows react to hover only; no pressed state, not focusable, no context menu | `src/components/match-row.tsx:7-111` | Medium |
| Title set in Barlow Condensed bold with wide tracking next to DM Sans metadata | `match-row.tsx:30,43,45` | Low |
| Search is an in-page field rather than a toolbar field | `src/pages/matches.tsx:76-169` | Low |

### 2.4 Import game and tip-off

What it shows: two numbered steps. Step 1 picks a game (Your team / All games segmented control, season, league, a list). Step 2 links a video (a dashed "Choose a video file" zone that opens the native picker) and shows the tip-off picker: a suggestion strip, the video, a range-input scrubber, transport buttons, and "Set tip-off here".

| Finding | Where | Severity |
|---|---|---|
| The suggestion strip swaps states instantly (checking → detecting → found) and each swap shifts the video below it | `src/components/tipoff-suggestion-strip.tsx:50-137` | High |
| The scrubber is a native `<input type=range>` with mouse events; no tooltip, no frame step, no rubber-band | `src/components/sync-point-picker.tsx:241-261` | High |
| "Use m:ss.d" (the suggestion) and "Set tip-off here" have equal weight; the found tip-off auto-seeks silently | `tipoff-suggestion-strip.tsx:77-131`, `use-tipoff-suggestion.ts:178,227` | Medium |
| `GeneratingSession` advances through four steps every 700 ms regardless of real progress | `src/components/generating-session.tsx:31-44`, `upload-zone.tsx:334-342` | High |
| `ImportSuccessDialog` navigates away while still open; it vanishes with the page | `src/components/import-success-dialog.tsx:57-65` | Medium |
| The file "zone" is a dashed box that only opens a native picker; no pressed feedback, no materialised success state | `upload-zone.tsx:874-919` | Low |
| Validation messages pop in and out, pushing the submit button | `upload-zone.tsx:958-986` | Low |

### 2.5 Game settings (`/matches/:id`)

What it shows: a centred form: title, date, team colours, video file, tip-off picker, rosters, danger zone. Every field saves on blur with a "Saved" indicator.

| Finding | Where | Severity |
|---|---|---|
| The "Saved" indicator mounts and unmounts; its fade class never runs | `src/pages/match-detail.tsx:346` | Low |
| Team colour swatches `hover:scale-110` with no pressed state | `match-detail.tsx:77` | Low |

### 2.6 Playlists editor

What it shows: a collapsible playlist browser (folders, playlists, sections, search, New Playlist); the playlist header (name, count, Split/Theater toggle); a toolbar card (Pre/Post inputs, Add Clips, Filter, Add Text Card, Play Playlist, Export ▾, Share); a selection strip when rows are checked; an optional filter strip; a table of clips; the player (video, clip timeline, transport card, Pre/Post ±1 s, Vertical crop, labels, note).

| Finding | Where | Severity |
|---|---|---|
| At 1280×720 the table shows only Period, Clock, Event; Player and Team are cut off behind a horizontal scroll (`min-w-[580px]`) | `src/pages/playlists.tsx:5624-5740` | High |
| The toolbar wraps to 2 or 3 rows depending on the Export label ("Export playlist" / "Export 1 selected"); every button moves when the selection changes | `playlists.tsx:5295-5462` | High |
| In Theater mode at 1280×720 the clip list is below the fold | `playlists.tsx:6133-6147` | High |
| The selection strip is static: selecting a row pushes the whole list down by its height | `playlists.tsx:5463-5564` | Medium |
| Reorder is native HTML5 DnD: browser ghost, no grab offset, `opacity-40` source, 2 px insertion line, no live movement; `reorderItems` has no rollback | `playlists.tsx:316-332, 3225-3444, 3119-3131` | High |
| Clicking a row plays it; rows are `<tr onClick>` with no `tabIndex`, no keyboard selection, no Delete key | `playlists.tsx:253-497` | Medium |
| Bulk remove has no Undo while single remove does | `playlists.tsx:4738-4758, 4779-4793` | Medium |
| Split/Theater toggle remounts the `<video>` (keyed panel groups) and detaches auto-advance | `playlists.tsx:6132-6164` | High |
| `react-resizable-panels` v4 sizes are pixels; `defaultSize={22} minSize={15}` are passed as percentages | `playlists.tsx:5752-5753`, `ui/resizable.tsx` | Medium |
| Browser panel collapse (⌘B) is an instant jump | `playlists.tsx:5066-5074` | Low |
| Playlist selection is forgotten when navigating away and back | `playlists.tsx` (observed) | Medium |
| `AddToDropdown`, the speed menu and the filter dropdowns are hand-rolled: not portaled, no animation, no Escape or arrow keys | `playlists.tsx:1545-1665`, `video-clip-controls.tsx:149-179`, `ui/multi-select-dropdown.tsx` | Medium |
| Context menu opens with an animation and closes with a cut | `ui/context-menu.tsx:21,75` | Low |
| Disabled-reason tooltips never show (`disabled:pointer-events-none`) | `ui/button.tsx:8`, `playlists.tsx:5345,5390,5451` | Medium |
| Export errors render as an inline red line under the toolbar | `playlists.tsx:5459-5461` | Low |
| `alert()` when creating a folder fails; `window.confirm` when deleting a label | `playlists.tsx:4010`, `labels/LabelPickerPopover.tsx:341` | Low |

### 2.7 Player

| Finding | Where | Severity |
|---|---|---|
| A click on the video does nothing; no play/pause glyph; the icon swaps on media events, not on press | `src/components/video-player.tsx:94`, `video-clip-controls.tsx:53-68` | High |
| No buffering indicator; cross-game source swaps show nothing | `playlists.tsx:2370-2402` | Medium |
| The clip timeline seeks on every `pointermove` unthrottled; hard clamp; no tooltip; the readout can exceed the clip length (0:35 / 0:13 observed) | `src/components/crop-editor.tsx:178-276` | Medium |
| Transport sits in a card under the video; in fullscreen a different floating bar is used | `video-clip-controls.tsx:116`, `playlists.tsx:5153-5217` | Low |
| Space is handled at document level by every mounted controls instance; the editor's and the browser's arrow listeners are both live while Add Clips is open | `video-clip-controls.tsx:101-113`, `playlists.tsx:3048-3089, 1107-1129` | High |
| Nothing is bound to →; J/K/L exist only in the tip-off picker, as single steps | `playlists.tsx:3048-3089`, `sync-point-picker.tsx:168-199` | Low |
| `F` with no playlist open enters native fullscreen with nothing to show | `src/lib/use-player-fullscreen.ts` (observed) | Medium |
| Trim is ±1 s buttons; no handles on the timeline | `video-clip-controls.tsx:194-213` | Low |

### 2.8 Add Clips

What it shows: a near-fullscreen dialog with a filter row (Game, Event type, Shot type, Situation, Team, Player, Leaders, Labels, Pre-roll, Post-roll, "N events"), a resizable split of an event table and a preview player.

| Finding | Where | Severity |
|---|---|---|
| Nine filters and two inputs are always visible; the primary action "Add clips" is disabled and grey until a row is checked | `playlists.tsx:1173-1339` | Medium |
| The dialog zooms from the screen centre, like every dialog | `ui/dialog.tsx:64` | Medium |
| Rows are `draggable` but can never reach a drop target behind the modal scrim | `playlists.tsx:1395-1407` | Low |
| The outside-click guard checks a stale attribute, so releasing a panel resize outside closes the dialog | `playlists.tsx:6171` | Medium |
| Event badges are wrapped two-line pills ("Shot Clock", "Off Rebound") in a narrow column | observed | Low |

### 2.9 Export, Send to phone, Share

| Finding | Where | Severity |
|---|---|---|
| The Share dialog swaps three phases (pick / uploading / resolve) with instant height changes | `playlists.tsx:6229-6313` | Medium |
| Send to phone has no Cancel while uploading; export cannot be cancelled while rendering | `send-to-phone-dialog.tsx`, `src-tauri/src/lib.rs:303` | Medium |
| Progress bars animate `width` with `transition-all` | `ui/progress-bar.tsx:28-29` and five inline bars | Low |
| The two Share dialogs (editor and Shared Playlists) differ in sections, footer and error handling | `playlists.tsx:6229-6437`, `my-playlists.tsx:1132-1243` | Low |

### 2.10 Shared playlists, Settings, Profile, Organization

| Finding | Where | Severity |
|---|---|---|
| Settings: five padded cards, each with a heading and a paragraph; the watermark toggle is a native checkbox | `src/pages/settings.tsx:41-138` | Low |
| Profile: a decorative gradient band; a dashed "sign out" card; account settings live here while Settings holds app settings | `src/pages/profile.tsx:216-498` | Low |
| Organization: tabs activate on mousedown (good), but the member role filter is a native `<select>` | `src/pages/organization.tsx:687-688, 800` | Low |
| Shared playlists: the feed heading says "My Playlists" for coaches whose navigation says "Shared Playlists" | `playlist/PlaylistFeed.tsx:132` | Low |

### 2.11 Auth and onboarding (from code)

Centred cards under the logo; Google and Apple buttons open the system browser. With an overlay title bar these screens must carry their own drag region or the window cannot be moved from them.

## 3. Findings by principle

| Principle | Finding | Severity |
|---|---|---|
| Response | No pressed state on `Button`; feedback on hover and after release | High |
| Response | Click on the footage does nothing; no play/pause glyph; no buffering indicator | High |
| Response | Import progress is a timer, not progress | High |
| Response | Scrubber seeks unthrottled; tip-off scrubber is a mouse-driven range input | Medium |
| Direct manipulation | Native HTML5 drag for clip reorder: ghost image, no grab offset, no 1:1 movement, no rollback | High |
| Direct manipulation | No trim handles; ±1 s buttons | Low |
| Interruptibility | No springs anywhere; 150 ms CSS tweens; menus cut on close | High |
| Interruptibility | Share dialog phases jump; tip-off strip jumps the video; success dialog vanishes with the page | Medium |
| Springs / behaviour | Panel collapse, selection strip, filter strip and theater toggle are instant layout jumps | Medium |
| Spatial consistency | Dialogs scale from the screen centre, not the trigger; menus have an enter path and no exit path | Medium |
| Spatial consistency | Update banner overlays the top; selection strip pushes the list | Medium |
| Materials | Opaque chrome; a blurred header nothing scrolls under; sticky headers without material | Medium |
| Materials | Brand amber doubles as hover fill and as the attention colour | Medium |
| Typography | Three families, one fetched at runtime; condensed face on every heading and dialog title; uppercase tracked labels; no size-specific tracking | Medium |
| Typography | Fixed-width columns clip Player and Team at the minimum window size; toolbar wraps | High |
| Reduced motion | Not honoured (two `motion-safe:` fades only); theme switch tweens everything | Medium |
| Familiarity | Icon rail with tooltip labels; binary appearance toggle in navigation; sign-out icon in the rail; no native chrome; no window-state persistence | High |
| Wayfinding | "Add Game" / "Import game" / "Import Game"; title case vs sentence case; "My Playlists" for coaches; Q5 vs OT1; playlist selection forgotten on navigation | Medium |
| Agency | `alert()` and `window.confirm`; bulk remove without Undo; no cancel for uploads or renders | Medium |
| Simplicity | Editor toolbar shows every control at once; Add Clips shows nine filters at once | Medium |
| Craft | `<title>SuperCoachAI</title>`, Vite favicon; dead components; `@dnd-kit` installed and unused; panel sizes in the wrong unit; `rounded` vs `--radius`; emoji in copy; duplicate key listeners; `F` fullscreen with nothing to show | Medium |
| Accessibility | Rail without `aria-label`s; rows not focusable; 94 `title` tooltips; focus rings missing on custom buttons | Medium |

## 4. Rules from the landing site's DESIGN.md deliberately dropped, and why

| Rule | Dropped because |
|---|---|
| No shadows, glass, blur or gradients | Apple's materials convey hierarchy through translucency and depth. A toolbar the content scrolls under, a menu with a soft shadow and a sheet with a dimmed backdrop are how a Mac app tells structure from content. |
| Hairlines as the only structure | Grouped inset lists and materials carry structure with less visual noise than lines everywhere; hairlines remain inside groups. |
| Barlow Condensed for every heading and figure | The platform font ships optical sizes, tracking tables and tabular figures, and matches every other app on the Mac. The brand lives in the wordmark. |
| "The clock is mono" | Tabular figures in the system font align clocks and counts without a second family; `ui-monospace` (SF Mono) stays for file names and codes. |
| Cyan is the only action colour, amber is only "live" | A single accent colour for selection and primary actions is the macOS convention; amber returns to meaning warning/attention only, never hover. |
| The unbroken ground, no cards | A vibrancy sidebar and grouped lists are a different ground on purpose: they are what makes the window read as a Mac window. |
| The icon rail | A source list with labels is the macOS sidebar; labels are not a tooltip. |
| Uppercase tracked labels | Apple uses weight and size for hierarchy, not caps. |

Kept from DESIGN.md: no eyebrow labels above headings (Apple agrees), league names in type, sentence-case copy, the event colour semantics (make/miss/rebound/assist/steal/block/turnover/foul), and the anchoring on the official record.

## 5. Kept on purpose

- Every capability of 0.7.0: import, tip-off suggestion, reorder with multi-selection blocks and groups, drops onto sidebar playlists and folders, text cards, trims, notes, labels, grouping, filters, export in 16:9 and 9:16, send to phone, share with who-watched, fullscreen, the onboarding highlight ring.
- Keyboard shortcuts and the native menu (⌘1–7, ⌘B, ⌘E, ⌘O, ⌘N, ⌘⇧F, zoom), extended rather than replaced. ⌘n opens the nth row the sidebar shows, whatever the space and the role show there (Games is ⌘3 in a personal space and ⌘4 in a club, where Shared playlists stands before it; Highlights is a row in a personal space only); ⌘7 is Organization. The sidebar draws its rows from the list the keys follow (`sidebarPages` and `goKeyOrder` in `packages/shared/lib/menu-shortcuts.ts`), and the native menu moves its keys when the rows change (`menu_set_go_keys`).
- The eight colour themes and cross-device sync.
- The event colour palette and the Free-plan watermark.
- Windows: standard window, opaque sidebar, same layout.

## 6. What the redesign does

Built on `design/apple-redesign` in six commits, one per milestone, plus fixes. Before/after captures of every screen above are kept outside the repository (`design-audit/desktop/` next to the checkout, with a gallery page), for the same reason as the audit's own screenshots.

### 6.1 The ten summary findings, after

| # | Finding | What changed | Where |
|---|---|---|---|
| 1 | Nothing moves like a physical object | Named springs (`snappy`, `standard`, `gentle`; `settle` with a little bounce only after a drag release). Menus, popovers and tooltips grow from their trigger and leave the same way; dialogs and sheets spring in and out; content that changes height (dialog phases, the tip-off strip, import steps) springs to its new height instead of jumping. | `src/lib/motion.ts`, `ui/dialog.tsx`, `ui/sheet.tsx`, `ui/auto-height.tsx`, `index.css` (`chrome-animate`) |
| 2 | Nothing responds on press | Buttons, rows, chips and menu items press on pointer-down (a darker fill and a slight scale); transport controls act on pointer-down; a disabled button still explains itself in a tooltip. | `ui/button.tsx`, `editor/transport-bar.tsx`, `editor/editor-toolbar.tsx` |
| 3 | Direct manipulation is simulated | A pointer drag engine replaces HTML5 drag-and-drop for clips: the row lifts under the pointer with its grab offset, neighbours slide aside as the gap moves, release carries its velocity into the landing (a flick lands at most one slot further), the list autoscrolls, sidebar playlists highlight and spring-load, Escape cancels, a failed save rolls back with Retry. Scrubbers track 1:1 with pointer capture, seek once per frame and rubber-band past the ends. | `editor/use-list-drag.ts`, `editor/drag-overlay.ts`, `editor/clip-scrubber.tsx`, `packages/shared/lib/list-reorder.ts` + tests |
| 4 | The editor breaks at its minimum size | Two-line clip rows (event and player; period, clock and team) fit any width; one toolbar row whose controls never move; the rarely used controls sit one level deeper (clip length, sort, text card in ⋯). Revised 2026-11-21: one play row across the four lists of plays (Teams Plays, the game view, Add clips, the editor), one 32 px line read left to right as clock · event · player and the coach's labels · score · label and playlist buttons; the event's colour is a dot beside its word, the labels quiet pills, and a narrow row gives way in a set order (the labels become dots, then the event its dot). | `plays/play-row.tsx`, `editor/clip-rows.tsx`, `editor/editor-toolbar.tsx` |
| 5 | The video is recreated on a layout toggle | One `<video>` for the editor's life, hosted by `PlayerStage`; Split, Theater and full screen move it, so playback and auto-advance continue. | `editor/use-persistent-video.ts`, `editor/player-stage.tsx` |
| 6 | Keys have several owners | Key scopes: only the topmost surface's keys fire (editor, Add Clips sheet, tip-off picker). F does nothing without footage. Backspace outside a text field no longer navigates back. | `src/lib/key-scope.ts`, `packages/shared/lib/player-keys.ts` + tests, `src/main.tsx` |
| 7 | The chrome is a web page | Transparent window with the system's sidebar vibrancy, traffic lights inset in the sidebar, a labelled source-list sidebar with the space switcher at the top and the account at the bottom, toolbars that content scrolls under with a soft edge instead of a line, the update offer as a card in the sidebar. Windows keeps a standard window. | `src-tauri/tauri.macos.conf.json`, `components/shell/*`, `root-layout.tsx` |
| 8 | One colour, three meanings | Hover and pressed states use neutral fills derived from each theme's text colour; selection uses the accent; amber is left to warnings. Revised 2026-11-20: a chosen row (the sidebar's page, an open game, a playlist, selected clips, the play on screen, a report row) is a neutral fill (`--row-selected`: `fill-2`, one step above a hovered row's `fill-1`; `fill-1` while the window is in the background; a shade darker under the pointer, `--row-selected-hover`), as Mail, Notes and Music mark it, lightened from `fill-3` on 2026-11-22 to sit near Notion's; the solid accent there read as loud, three blocks of it on one screen competing with Add clips. Menus and pickers highlight the item under the pointer or the keys with a neutral fill too (a destructive item with a red tint, its text red), and a pressed filter chip is a grey fill. The accent stays on controls: checkboxes, switches, focus rings, primary buttons, a calendar's chosen day. | `index.css` (derived tokens), the `hover:bg-accent` sweep |
| 8b | Dividers | Revised 2026-11-25: the window's sidebar is resizable by its right edge, as Mail's, Notion's and Linear's are (180 to 360 px, 220 by default, kept per machine). A click on its edge hides it and brings it back at the width it had; dragged shut, it comes back at 220. Hidden, its edge is the window's left edge, there to hover, click or pull out. Its edge is the one accented divider: a 2 px blue line on hover or drag, with a Hide/Show sidebar label. Every inner divider (the playlist browser's edge, the editor's split panes) is a hairline that thickens to a 3 px gray line on hover and darkens while dragged. Both sidebars share one drag (rubber-banding, velocity-carrying springs). | `lib/use-column-resize.ts`, `shell/sidebar.tsx`, `editor/browser-column.tsx`, `ui/resizable.tsx` |
| 9 | Three typefaces | The system font with macOS text styles (size-specific tracking), tabular figures for every count and clock, no font fetched at runtime, no uppercase micro-labels. | `index.css`, `index.html` |
| 10 | Reduced motion is ignored | `MotionConfig reducedMotion="user"`; CSS fallbacks turn menu motion into a fade and stop pulses; reduced transparency makes materials opaque; increased contrast strengthens separators; a light/dark switch no longer animates every colour. | `App.tsx`, `index.css`, `theme-provider.tsx` |

### 6.1b Player controls (revised 2026-11-26)

The controls used to float over the footage, QuickTime-style, and show on every pointer move and whenever the video was paused. They covered the bottom fifth of the picture, where a broadcast keeps its score and clock, which is what a coach reads to fix a sync; and a clip's drawings, slow sections and keyframes, marked on that scrubber, were only in sight while pointing at the player. Viewing apps (YouTube, QuickTime) float their controls because watching is the whole task; review and editing tools (Final Cut, Premiere, Frame.io, Hudl's web player) dock the transport under the picture because every pixel of it is information.

- **Docked, always there:** one black row under the footage (`PlayerStage`, `.player-dock` in `index.css`, 44 px), the footage's black carried on so picture and controls read as one object: Previous · Replay · Play · Next · Stop, the scrubber with its marks, "3 of 28", sound, speed, full screen. On the picture are only content (drawings, notes, the crop window) and acknowledgement (the play/pause glyph, the spinner, a failure).
- **Narrow** (under 520 px: Add clips, a narrow column): still one row, so the height never changes under the pages that fit the footage to their column (they take `PLAYER_DOCK_HEIGHT` off): Replay, Stop, the scrubber's times and "3 of 28" give way to the track; R still replays and the hover bubble still says the time.
- **Never comes and goes in a window**, so nothing under it moves: with nothing to control (drawing, a card with its inspector, a missing file) it stays, dimmed and inert.
- **The game view's controls have no scrubber**: the game timeline under the Now bar is its scrubber, and the controls say the video's time. A play being checked for sync gets its clip's scrubber there.
- **Full screen:** when the screen leaves room under a 16:9 picture (any 16:10 Mac), the picture and its dock are centred in the black and the dock stays; on a 16:9 screen the controls float over the picture as before and hide after a moment of stillness. A trim in full screen floats too (its bar is two rows). A click anywhere in the black around the picture plays and pauses, and a double-click leaves full screen.

### 6.2 Screen by screen

- **Shell:** System / Light / Dark is a segmented control in Settings and follows macOS by default; the eight colour themes flow through the new materials, fills and selection.
- **Home, Library, Settings, Profile:** grouped (inset) lists with two-line rows; one primary action per toolbar.
- **Playlists editor:** the floating QuickTime-style bar (scrubber, transport, "3 of 28", speed, full screen) over the footage, hiding while it plays (docked under the footage since 2026-11-26, §6.1b); a click on the footage plays and pauses with a brief glyph; a spinner while the decoder is behind; one highlight springs from row to row with playback; per-clip clip length as steppers under the player.
- **Selection:** the actions float in a pill over the list instead of pushing it down; bulk remove can be undone; Escape clears.
- **Playlist browser:** a source list in its own column that resizes 1:1, resists past its limits, collapses with a spring (⌘B, or a flick inward) and remembers its width.
- **Add clips:** a sheet that drops from under the toolbar; event types as one row of chips; the preview on the same player stage; Return ticks the playing clip, ⌘↩ adds.
- **Import:** numbered steps that become checks; the picked game as a chip; the video target is a button that becomes the file's card with its length; one status line beside the Import button; save progress that reflects the real save; the confirmation leaves before the page changes.
- **Tip-off:** footage and controls as one object; steps of 10 s, 1 s and one frame at the file's own frame rate; J/K/L; a large readout; the suggestion's "Use" is the primary action while it is on offer; the confirmed tip-off stays visible.
- **Export, send, share:** closing Send to phone cancels the upload, and a render still running is discarded; Share is one dialog whose phases cross-fade; the format choice is two pressable rows.
- **Also fixed:** `<title>` and favicon; panel sizes in the right unit; the Add Clips outside-click guard; event badge colours defined in `packages/shared` are always generated; seven unused components and `@dnd-kit` removed.

**Part 2, the remaining screens** (one commit per group after the audit commits):

- **Shared playlists and the player view:** a toolbar with search and From/Team pop-up buttons; coaches switch *Shared by me* and *Shared with me* in its centre. The feed opens on what to watch next, then New, In progress and Watched as grouped rows with progress rings. Opening a playlist pushes a watch view on the editor's stage and floating bar, with the clip list beside it and the coach's note under the footage; text cards pause like footage, speed carries across clips, ↑/↓, Space, R, J/K/L and F work as in the editor. The dashboard is one grouped list whose rows spring open into their recipients; both Share dialogs use one recipient picker.
- **Club (Organization):** Teams and Members switch in the toolbar; seats and expiry are one group with bars; teams open into their members; removing a member asks first; the invite dialog is one dialog whose link settings cross-fade in, with pop-up buttons and a token field.
- **Game page:** a settings form (title, date, team colours, video, tip-off collapsed to its time with Adjust, rosters, a destructive row to delete).
- **Signing in and joining a club:** one frame under the app's mark; pages cross-fade while the column springs to its height; fields in one inset group with inline errors; Continue with Apple in Apple's style.
- **Gates and dialogs:** a shared status screen for the device limit, an unavailable workspace, the crash fallback and loading; alert-style upgrade and delete dialogs; feedback with a real text area; relink, devices and the marketing switch as grouped rows; one date format everywhere; no `alert()` or `window.confirm` left.

**Part 2, the features that weren't built** (four more commits):

- **Stopping an export:** exports run as jobs the webview can stop (`cancel_export` kills ffmpeg mid-segment). Save to computer gets a stop button in its progress pill (and ⌘.); closing Send to phone stops the render itself; cancelling a share stops the clip being cut. A stopped or failed export never leaves a file at the chosen path (the final pass writes a hidden partial and is renamed on success), temp files are always deleted, and quitting the app mid-export kills ffmpeg and deletes what it was writing.
- **Keyboard focus in the clip list:** a macOS table's model. A focus row (kept apart from the selection) follows whatever plays; Shift+↑/↓ extends the selection from an anchor, ⌘↑/⌘↓ and Home/End go to the ends, Return plays the focused row, Delete removes it (with Undo) when nothing is selected, Shift+F10 opens its menu. Shift-click selects a range; ⌘-click toggles. The ring shows only while the keyboard drives the list. The playing row is now matched by game and event, which marked the wrong row in multi-game playlists.
- **Filter bar:** above the list rather than inside it; it and the collapsed "Filtered" strip spring the height and cross-fade. Hidden rows leave the selection.
- **Trim handles:** QuickTime's trim bar replaces the transport (T, the Trim button, or "Trim clip…" in a row's menu): the clip framed in yellow on the footage around it, the play marked, handles that drag 1:1, show the frame under them and resist at the start of the video, the play itself and a one-second clip; Space plays the trim, I and O set an end at the playhead. A trimmed clip that recipients already had is uploaded again, so they get the new cut. Every clip window in the editor now comes from the same function as exports.

## 7. Known gaps and next steps

**Verified:** typecheck, production build, shared tests, `cargo clippy` and `cargo test`; every screen above walked through on one Mac (macOS 15, Retina display) in Courtside, Scoutable Dark and Aubergine, at 1280×720 and 1728×1018. Exercised by hand: reorder (with cancel), sidebar hover and spring-loading, the selection pill, bulk remove and Undo, the Add Clips sheet with chips and Leaders, the tip-off picker's keys, picking a game for import, Send to phone up to rendering (then cancelled), the Share dialog.

**Not verified:** a Windows build; macOS 26; the reduced motion, reduced transparency and increased contrast settings at runtime; the reorder rollback against a failing network; a complete import, share upload or export (nothing was saved or sent from the branch).

**Planned but not built:** nothing left from the first list; see part 2 above.

**Part 2 features, verified by hand** (on a throwaway playlist made for the purpose and deleted afterwards): stopping Save to computer mid-render (nothing left at the target, no temp files, no ffmpeg); an export that finishes and is renamed into place; closing Send to phone mid-render and reopening it fresh; quitting the app during the final pass (the hidden partial and the temp files are deleted, ffmpeg goes); Shift+↓ ranges, Shift-click, Delete with Undo, Shift+F10; the filter bar and its strip; a trim dragged with the frame preview, played with Space, kept with Return, still there after a reload, and a trim cancelled with Esc.

**Part 2 features, not verified:** a trim on a clip of a shared playlist (the re-upload); cancelling a share mid-cut; VoiceOver reading the clip list; reduced motion on the filter bar.

**Left from the audit:** playlist selection forgotten when navigating away; window size and position are not remembered; some `title` tooltips remain in the editor. (Part 2 redesigned the player-facing pages, Organization, the game page, auth and onboarding, moved the player view onto the editor's player, aligned the two Share dialogs and removed `alert()` and `window.confirm`.)

**Part 2, not verified:** the player feed with real data (the account used has nothing shared with it; the screenshot uses made-up playlists); the signed-out screens were reached through a temporary navigation shortcut, not by signing out; the device-limit and unavailable screens were forced the same way; nothing was submitted (no invites, shares, reminders, sign-ins or joins). The shared `relativeTimeShort` still formats older dates in Swedish for web and mobile; the desktop now uses its own English formatter.

**Next steps, in order of value:**

1. Run the branch on Windows and on macOS 26 before anything ships; the transparent window and vibrancy are the parts most likely to differ.
2. Window-state persistence.
3. Merge the playlist browser into the sidebar (Notes-style), so the editor gets the full width.
4. Virtualise the clip list above about 1,000 items.

**For release notes, if this ships:** the appearance follows macOS by default for anyone who never picked Light or Dark (a synced choice is kept); the window uses `macos-private-api`, which rules out the Mac App Store (accepted).

## 8. The game view (2026-11-14)

The game page's Game view (`docs/game-view.md`) was built after this audit, with the same rules. A pass over it against the same principles found these, all fixed on `design/game-player`:

- **The scrubbing was not by the video.** The game's timeline was a band across the bottom of the page, under the footage and the list alike, with the Now bar and up to 190 px of empty space between it and the picture. It is now part of the player: under the Now bar, as wide as the footage. The play list has its column's whole height.
- **The only player without a scrubber.** The stage carried its scrubber only in full screen. It carries it in a window too: the whole file on a straight scale with elapsed and total time, which is also the way into warm-up and the breaks that the timeline folds to a few pixels.
- **The same words twice.** The controls over the footage repeated the quarter, clock and score that the Now bar says 20 px below. In a window they no longer do.
- **Words struck through, and a box over the picture.** The team names and the largest lead sat on the graph's line; they keep a rim of the page's colour, and the names start clear of the playhead's place when a game opens. What the pointer is on is one line in the row under the track, so it never covers the footage and is never cut by the window's edge.
- **A cut chip with no sign of more.** The moment chips scroll sideways; the row now fades at the edge where more wait, as Add clips' event chips did (one component, `ui/scroll-row.tsx`).
- **A nudge drawn as focus.** The first visit's "Choose playlist…" was ringed exactly as keyboard focus is; it is tinted.
- **A thumb out of its track.** Every switch's thumb was animated by layout, so it left its track whenever the page around it moved (seen on Details). Its place comes from the switch's state.
- **A mark for every play, and none that read.** The timeline drew a coloured tick per play (a mark every other pixel in nine colours for a whole game) while its runs were three-pixel bars and its timeouts small triangles. It draws the game's landmarks now: a run is a shaded stretch with its score printed, a timeout a pause mark with a hairline through the graph, and the plays are marked only with a filter on or zoomed into one quarter, in one colour. A click means what is under it (a run, a timeout, a play's mark, else that second). The hatched breaks and two unlabelled guide lines went, and the strip is 12 px lower (`docs/game-view.md`, "No mark per play for the whole game"; spec `J-game-strip`).
- **A zoom that cut.** The timeline's zoom was written as a spring but read its starting scale after it had already been set to the target, so from rest it moved nothing. It springs from the scale on screen, and the quarter's play marks ride along.
- **Full screen said nothing between plays, and a narrow Now bar cut the name to "#…".** In full screen the controls say what the Now bar would, between plays too. In a narrow column the Now bar's key hints give way before the player's name does.
- **Added:** a sideways swipe on a trackpad (or Shift with a wheel) scrubs, over the timeline or the footage.
- **Tabs that read as a switch.** The open games' tabs sat under the toolbar that belongs to one game, as equal pills filling the row, right below the Game | Details control. They are the page's top row now, at their own width from the left, the shown game's tab leading into its toolbar, with a + that opens a game picker, a × on the right, drag to reorder, ⌘W for Close Tab, and the Library marking the games that are open. The bar is there with one game too (a single tab with the + after it, and nothing to close it by): shown only from two games, the way to a second tab was ⌘T and the File menu, and was not found.
- **No way from one thing to another.** Every page had its own search field and nothing went across them. One search over the space now opens from ⌘K (Ctrl+K), from Search at the top of the sidebar and from Go > Search…: a panel in the upper part of the window that offers what was opened last, then finds playlists, reports and games by name, grouped in the sidebar's order (`docs/search.md`). It comes down a few pixels on the `snappy` spring and leaves the way it came; its list is never animated. The scrim dims and nothing is blurred, so a video behind it plays on undisturbed.

**Verified:** the headless spec `H-game-player` in WebKit and Chrome at 1440×900, 1280×720 and 1024×640, light and dark. **Not verified:** the swipe on a real trackpad (its feel and direction), a two-hour recording, full screen in the app, Shift with a wheel on Windows.

**Kept on purpose:** the full-width selection fill (the editor's), the Play button over the first frame, two position marks on two scales (the player's bar is the file, the timeline is the game).

## Toolbar in a narrow window (2026-11-20)

The editor's toolbar holds about 560 px of actions; below some 1,200 px of window the title and its subtitle had
no room left and disappeared. Like a Mac toolbar switching to Icon Only, the bar now has a compact form
(`Toolbar`'s `compactBelow`, measured on the bar itself, with 32 px of hysteresis): Filter, Play, Add clips,
Export and the Clips | Report switch show their icons only, their labels as tooltips and accessible names
(`ToolbarAction`, `useToolbarCompact`). The title fills the room between the leading items and the actions, so the
actions stay put on the right whatever the title's length; beside a subtitle of parts (the editor's count and its
game) the title takes at most two thirds, and the game's name keeps a few letters to click.

**The game and team pages (2026-11-23).** Their toolbars held the back button, a three-way view switch, the title
and the "Adding to" control with Open playlist (and New report on a team), and nothing gave way: in a 1,024 px
window with the sidebar, the game's title kept 4 px and a team's name none, while every label stayed. Their bars
step by the title itself (`compactBelow="auto"`, `packages/shared/lib/toolbar-fit.ts`), not by a width: what sits
beside the title changes by 200 px and more once a playlist is chosen. When the title would be cut, the bar goes
compact: Open playlist and New report show their icons. If the title is still cut, the bar goes tight: the
subtitle (a team's season) goes and "Adding to" drops its words, keeping the playlist's name and count. The
sidebar toggle, the title, the playlist and the view on screen always stay. Each step is measured on the bar and
drawn before the frame is painted (no label flickers out and back), and a step back needs the saving it took plus
32 px.

**The way around stays put (2026-12-10).** Back and the Game | Stats | Details and Season | Plays switches used to
follow the same steps, so Game and Plays (with their collect control) showed icons where Stats and Season showed
labels, and the switch shrank and slid when another view was picked. Now they go by the bar's width alone
(`useToolbarNavCompact`, `NAV_COMPACT_BELOW` = 900 px of bar, 32 px of hysteresis; decided in the same pass, before
the steps measure): the bar is as wide on every view of a page, so the switch keeps its labels and its place,
and gives way only as the window narrows (icons from about a 1,100 px window with the sidebar). Back becomes its
chevron at the same width, as iOS drops a back button's title first, with "Back to …" in its tooltip. Headless:
`V-toolbar-fit` "picking another view never moves or collapses the view switch".

## Buttons and filters (2026-11-21)

Controls that sit on a bar are quiet, after Notion's search filters: no fill, ring or shadow at rest, a neutral fill (`fill-2`) on hover, while their menu is open and while a filter is on, and a width that is their label's (`components/ui/filter-button.tsx`: `FilterButton`, and `quietControl` for triggers with their own markup). Every filter dropdown, the presets and game pickers, Leaders, the game view's Filter button and the choice menus of toolbars (`PopUpButton`, default `variant="quiet"`) use it. Filter chips are a fill at rest and a darker fill when pressed, with no ring. Borders stay where something is typed into or set in a form: text and search fields, the colour and date pickers, and `PopUpButton variant="field"` in dialogs and settings rows. The second button of a pair (`variant="outline"` and `"secondary"`, the collect control, the export progress pill) is the lightest fill (`fill-1`) with no ring or shadow, `fill-2` on hover and `fill-3` pressed, so it sits about as light as a hovered row, as Notion's buttons do; the accent stays on the primary action.
