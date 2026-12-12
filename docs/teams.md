# Teams

The desktop's **Teams** pages: the league's table and a page per team, with
each team's season from the league's numbers. Step 1 of the opponent page
(design: `docs/superpowers/specs/2026-11-21-team-page-design.md`, plan:
`docs/superpowers/plans/2026-11-21-team-page.md`), and step 2, the team's
plays in the coach's own games (design:
`docs/superpowers/specs/2026-11-21-team-plays-design.md`, plan:
`docs/superpowers/plans/2026-11-21-team-plays.md`). Step 3 is reports that
start from a team: New report in a team's toolbar and beside "Your next
game" (docs/scouting-reports.md, "Starting from a team").

## Where it lives

- **Sidebar:** Teams, the last row a coach or admin sees (Go menu, ⌘5 in a
  club; Organization is ⌘6). Players don't get it.
- **`/teams`:** the league picked in the toolbar's pop-up, each league's
  current season only (rosters are synced for current seasons alone). It opens
  on the league chosen last in this space (localStorage
  `scoutable_teams_league:<orgId>`), else the space's "Your team"'s, else the
  league of the coach's newest Genius game, else the first
  (`packages/shared/lib/teams-league.ts`). Until the library and Your team
  are read, the league shown last in the space (`scoutable_teams_league_shown:<orgId>`)
  stands in for their pick, so the page doesn't draw a league it's about to leave.
- **`/teams/:competitionId/:teamId`:** a team, by the ids the season uses
  (Genius gives a team a new id each season).
- **`/teams/find/:leagueTeamId`:** a stable team (`league_teams`) to its newest
  season's page; search uses it, and a report's opponent will.
- **From a game:** in the Stats view, each team's name opens its page once the
  season is in; Back returns to the game. Back from a team is always the page
  before, whatever opened it (`docs/navigation.md`).
- **Search (⌘K):** a Teams group after Games, this season's teams from the team
  catalogue (`docs/search.md`).

## The league

One table per group (Basketettan Herr and Dam are played as Norra and Södra;
the other leagues are one table): place, team, W–L, points per possession
scored and allowed, how many of its games the coach has, and the last five as
dots. "Your next game" sits above when the space's team plays in this
competition, with New report (or Open report) for that opponent beside it. Built by `leagueTables` and `nextGame` in
`packages/shared/lib/team-schedule.ts`.

## A team

Top to bottom, each section plain data made in `packages/shared` (step 3 will
store a section in a report and the web page will draw it):

- **Header:** the standing line, the next or last meeting with the coach's
  team ("You play them Sat 28 Nov, away."), a bar per regular-season game (up
  for a win, down for a loss, as tall as the margin up to 20; a dot under a
  game you have imported, which opens it on Stats), and "12 games played · 3
  imported" (`team-copy.ts`, `formStrip`).
- **What stands out** (`team-keys.ts`): up to three keys with the ball and
  three without, as sentences. A number is a key when the team has played 5
  regular-season games (`MIN_KEY_GAMES`), sits among the best or worst two of
  its group (`KEY_EDGE`), and is at least two standard errors from the group's
  average (`KEY_ERRORS`; the error is one game's usual swing ÷ √games). Shooting
  (eFG%) and the free-throw rate are never keys. Under 5 games the section is
  one line; with nothing that qualifies, another.
- **How they play** (`league-season.ts`): offence left, what it allows right,
  the game Stats view's five rows plus the share of shots from three, on fixed
  scales (`PROFILE_SCALE`), the group's average as a 2 px line, the place in the
  group beside each number (from 5 games). Then pace and points a game by
  source. Nothing here opens plays.
- **Players** (`team-players.ts`): who does what, by volume (most three-point
  attempts and offensive rebounds a game, free throws a game, and the best and
  worst free-throw percentage from 20 attempts; players with 3 games), then the
  league's season averages, most minutes first. The roster is
  `league_player_teams` for this season's team id; the lines are the league's
  season page. Earlier seasons have no roster.
- **Lineups** (`season-lineups.ts`, `team-lineups-section.tsx`,
  `use-team-lineups.ts`; see "Lineups" below): who starts, who closes, how
  deep, then Fives | Pairs | On/off.
- **Games:** the next two still to play, then the played ones newest first:
  "Imported" opens the game on Stats, **Import** opens the import page
  with that game chosen (`ImportPick`), else "No play-by-play" or the tip-off.

A team is measured against its own group: places, averages and keys count only
its group's teams; one game's usual swing is competition-wide. The game's Stats
view ranks within the group too (`seasonContext`), so the two pages agree.
Values equal but for rounding in the sums share a place and are never a key
(`apart`).

"Imported" is per coach: a coach reads only their own games
(`useLibraryGames`, `listMatchesLight` with `ownOnly`), archived ones included.

## Plays

A team page has two views, **Season | Plays** (`?view=plays`), leading in the
toolbar after Back. Numbers from the coach's video never mix with the
season's: they say "in your N games", sit in secondary text, and are the only
numbers that open plays.

**Your games** for a team are the coach's own library games of this team in
this competition, regular season and finals alike (`teamLibraryGames` in
`packages/shared/lib/team-video.ts`). The team's side in each comes from the
fixture (`TeamGameRow.home`: home is `teamNumber` 1), never from names. They
are read once per team for both views (`apps/desktop/src/lib/use-team-plays.ts`):
the games' rows, then their plays four at a time, newest first, through the
shared plays cache; a read for a team the page has left never lands.

**On Season**, once every game is read (`teamVideo`):

- "Watch all n plays" after the coverage line;
- under a key with plays, one line and Watch (`keyStatOf`, `videoKeyLine`):
  threes (made of attempted), offensive rebounds, turnovers; without the ball
  "against them" and "turnovers forced". Points per possession and pace have
  none. A count of 0 shows without Watch;
- "Their shots in your games": the team's field goals on one half court and
  made of attempted by zone, each zone with Watch. Only games with shot
  positions count, so dots and zones agree; older games are named in a line;
- Players gains "In your games" (games, Watch) or "Not in your games".
- a game whose plays couldn't be read is said after the coverage line ("Couldn't
  read the plays of 1 of your 3 games.") with Try again, which reads every game
  not read yet; the counts leave it out.

Every count is the length of what its Watch opens (`pickKeys`), counted by
the Stats view's own rules (`gameBox`, `gameShots`).

**Plays** (`components/team/team-plays-view.tsx`): With the ball | Without the
ball (what the team's opponents did against it); Games, every one of the
team's games ticked to start, no limit; then the bar every list of plays has
(`PlaysFilterBar`, see docs/game-view.md): Filter (players, shot type,
situation, When with quarters and moments, labels; ⌘F) and Presets (surface
`team_plays`); what Watch picked as a token ("Turnovers · 41") with ×; the
event chips. The filters sit over the list, so the footage starts at the top
of its column. Over the list, the count
line every list of plays has (`PlaysCountLine`): "231 plays in 3 games",
Clear filters while a filter or the pick is on (it clears both), and "Newest
game first". The list is newest game
first, each game's plays in game order, a header per game (the top one pinned),
windowed (`teamPlayRows`, `team-play-list.tsx`). A game whose video isn't on
this computer, or isn't synced, is dimmed under one line with the way to fix
it, and playback skips it.

- **The pick** is a definition (a key stat and side, a shot zone, a player),
  carried in the router state with the side, so a reload keeps it. Flipping
  the side moves a key stat to its counterpart; a zone or a player has none
  and the pill goes (`flipPick`). A pick that matches nothing says "No plays
  match." with Clear filters.
- **Playing** (`use-cross-game-playback.ts`): a click plays a play from its
  pre-roll to its post-roll (the editor's defaults, 10 s and 3 s) and runs on
  to the next listed play that can play, loading the next game's file, until
  the last. Add clips' seek and run-on, with its queue replaced by the listed
  rows. Add clips itself is unchanged.
- **Collecting** is the game view's (`useCollect` with a `CollectScope`: the
  team's games, the target remembered per team as `team:competition:team`, no
  way back from the editor, surface `team_plays`). Labels are read for all the
  games at once (`useClipLabels` takes several games).
- **A play's row** is the shared play row (`components/plays/play-row.tsx`,
  the same as the game view, Add clips and the editor): clock, the event as a
  dot and a word, the player with up to two labels, then Label and the
  playlist slot (+, or a ✓ once the play is in the target). Label and + show
  on hover and on the play on screen; the ✓ always shows. A right-click opens
  the game view's menu (the target, another playlist, a new one). A row's
  Label, + and menu act on the selection when the row is in it, else on that
  row alone (Finder's rule); the keys act on the selection, else the play on
  screen. Picking plays is the game view's (docs/game-view.md, "Picking
  plays"): a plain click plays and keeps the picked ones, the count line's
  check selects all, and while plays are selected it becomes the bar (Add 12
  to the target, Add to…, ×). "Add all n" while a filter or a pick is on.
- **Under the player** is the game view's Now bar (`GameNowBar`): quarter,
  clock and the game, the event, the player, the labels the play has, the
  same label again (⇧G), Label (G) and Add (A), or "In playlist" once the
  play is in the target. A label put on by a key shows there at once.
  Holding Option shows which label each key puts on over the footage
  (`GameLabelKeys`), and the footage holds while a label picker is open, as
  in the game view.
- **Keys** (scope `team-plays`, only while Plays shows): Space, J K L, ← →, R;
  ↑ ↓ the previous or next play that can play; A add; G label; ⇧G the label
  used last (it only puts it on); ⌥1–⌥9 a label's key (a toggle); both say
  what they did in a toast with Undo, through the game view's
  `usePlayLabelKeys`. ⌘-click and Shift-click select, Shift+↑ ↓ extend,
  Return picks the play on screen, ⌘A every listed play the target can take,
  Esc lets go. A click on a play takes the keyboard from the toolbar's
  switch, whose arrows would otherwise move between its options.
- **The divider between the list and the player drags** (`autoSaveId`
  `team-plays`, panels `plays` and `player`): the list from 320 px to 60 %,
  the player as large as its column allows at 16:9 (`useStageFit`), never in
  a scroll. A double-click puts it back; the split is kept for the session.
- **With none of the team's games**, Plays offers their latest importable
  game ("Import their latest game: at Beta, 22 Nov").
- Plays is mounted the first time it shows and kept: switching back and forth
  keeps each view's scroll and Plays' filters, and nothing plays while Season
  shows. Plays fades in the first time it shows (150 ms; none with reduced
  motion). Until the coach's library is read, Plays shows its skeleton, never
  "None of their games are imported yet."; a filter menu's type-ahead keeps
  its letters (Plays' keys ignore keys inside a menu, list box or dialog).

## Lineups

Built 2026-12-10 at Leonard's ask ("which fives work" is what coaches value
most in Stats). His calls: **every game the team has played** counts, not only
the coach's imports; **every minute** counts (no garbage-time filter); Fives,
Pairs, On/off, the scout lines and Watch all in the first version.

- **Data:** the play-by-play of every played game of the team in this
  competition with play-by-play upstream (`TeamGameRow.importable`), read
  through the `genius` function's `match` action (its `genius_match_cache`;
  an uncached game costs the Warehouse one or two calls once, a league season
  a few hundred), four reads out at a time (the next starts as one lands, so a
  slow game holds up no other), newest first, mapped with
  `normalizeGeniusActions` and kept in memory for the app session (80 games,
  `use-team-lineups.ts`). Reads of one game asked for at once share one request
  (`readMatch` in league-data.ts: the team's newest game is read for shirt
  numbers too), and the function keeps a competition's fixture list a minute in
  memory for the existence check, so a season's reads don't each load it. Nothing is written. The team's side is the
  fixture's, never a name.
- **Counted** by `seasonLineups` from each game's `gameLineups`, so the season
  says what its games say: a five's games, minutes, possessions (the box
  score's one formula, both ends averaged), points for and against, offence,
  defence and net per 100. A five is rated from `LINEUP_MIN_POSS` (50)
  possessions, a pair from `PAIR_MIN_POSS` (100), a player's on and off from
  `ONOFF_MIN_POSS` (50) each; under it Off, Def and Net are a dash and
  the raw plus-minus beside them says what happened. Fives and pairs under
  five minutes together (`LIST_MIN_SECONDS`, Leonard 2026-12-10) are left
  out, with one line saying how many ("160 fives under 5 minutes together
  aren't listed."). The table lists the most-used of the rest whatever their
  sample (ten, then "Show all"): on real
  Superettan data (Malbas, 12 games) a team used 172 fives and the busiest
  played 21 minutes, 39 possessions, so at this level fives describe and
  pairs and on/off rate. A game with no score counts its time and not its
  possessions.
- **Scout lines** (`lineupLines` in `team-copy.ts`): the five that started
  most ("Started Lind, Berg, Ek, Al and Nyström in 11 of 14 games."), the
  five that closed most close games (closed = played most of the last five
  minutes of the fourth and overtime; close = within `CLOSE_GAME_MARGIN`, 10,
  with five minutes left), and how many players average
  `ROTATION_MINUTES` (10) minutes. Each is left out with nothing to say.
- **Fives:** faces when anyone has a photo, numbers and family names,
  "Started n", GP, Min, Poss, +/-, Off, Def, Net; sorted by minutes, every
  column sorts. **Pairs:** the same for two players. **On/off:** the
  team's net per 100 with each player on and off the floor, and the
  difference; on and off add up to the team.
- **Watch:** a five that was on the floor in any of the coach's own games
  gets "n games · Watch", which opens Plays with the lineup pick
  (`{ kind: "lineup", personIds }`): With the ball the team's plays while
  that five was on, Without the opponents' plays against it, so flipping the
  side keeps the pick. The season's numbers and the video's count never mix.
- **States:** "Reading their games… 6 of 14" with a skeleton; every game
  failed: "Couldn't read their games." with Try again; some failed: the
  footer says how many, with Try again.

## Open teams

A coach scouting two or three opponents goes back and forth between them, so
every team whose page is visited becomes a row under **Open teams** in the
sidebar, after Open games (`apps/desktop/src/components/shell/open-teams.tsx`).

- The rows are the open games' own (`components/shell/open-tab-rows.tsx`, which
  Open games draws too): a row opens on the click and can be dragged into
  another order; its ×, a middle click, Delete and its menu (Close Tab, Close
  Other Tabs) close it; ↓ and ↑ move between rows. The team on screen is the
  selected row, and the Teams row is not.
- A row opens its team as it was left: Season or Plays, the side and the pick
  (the page's search and router state, kept in memory for the app session).
  The scroll is not kept.
- Closing the team on screen goes to the next open team (the one after it,
  else before), and closing the last goes to Teams. A team that isn't on
  screen just leaves the list.
- Six at most, by the open games' rules (`packages/shared/lib/game-tabs.ts`):
  the team shown least recently makes room, without a notice, since every team
  is one click away under Teams. A team joins the list once its name is known,
  so a team the season doesn't list never does.
- Kept per user and space across launches (localStorage
  `scoutable_team_tabs:<user>:<space>`, `apps/desktop/src/lib/team-tabs.ts`)
  and forgotten on sign-out. A team is open in the space its page was opened
  in: a space switch with its page on screen goes to the new space's Teams
  (`apps/desktop/src/lib/space-switch.ts`) and leaves the team among the first
  space's open teams. Ids are `<competition>:<team>`
  (`packages/shared/lib/team-tabs.ts`).
- No + and no keys of their own: Teams is the row above, and ⌘T, ⌘W, ⌃Tab and
  Reopen Closed Tab stay the games'.

## Data

Two answers of the `genius` function, both already cached server-side, read
together per competition (`apps/desktop/src/lib/league-data.ts`, which the
Stats view's season context and reports share):

- the **season** (`action: "season"`, part 2's): every game's team totals and
  the standings, with each team's group (`poolNumber`);
- the **fixture list** (`action: "fixtures"`): names, dates, scores, logos, and
  since this step each fixture's group name and number (`phaseName`,
  `poolNumber` in `trimFixture`). A function without them titles groups
  "Group 1", "Group 2".

### What it reads and when

Nothing on these pages waits on the Warehouse once a league has been read by
anyone, and nothing waits on the network once this device has seen it:

- **On the device:** league-data.ts keeps each competition's season and
  fixtures in memory and in localStorage (`scoutable_league_data_v1:<id>`,
  `packages/shared/lib/league-data-cache.ts`; the newest 8, about 200 KB
  each, league-wide data only). `useLeague` draws a league seen before in the
  same render that asks for it, with no skeleton, after a restart too. A copy
  older than half an hour is read again behind the table and swaps in only
  when it differs; a read that fails keeps what is on screen, and "Couldn't
  load the league." shows only with nothing to show.
- **The league menu:** opening it starts reading every league in it, so the
  one picked is usually in by the click.
- **The function:** a stale season, and a stale fixture list asked for with
  `staleOk` (every display read; never the importer, which waits for the fresh
  list to find last night's game), is served at once and refreshed behind the
  response. One reader claims the refresh (`fetched_at` compare-and-set, two
  minutes), so readers arriving together spend the Warehouse quota once. Only a
  competition never read waits for the Warehouse.

The players' season lines come from Genius's hosted season page, as stats cards
read them; `SeasonLine` gained `ftaPg` (optional) for free throws a game. No
migration and no new Genius calls.

## Rollout

1. Part 2's migration (`genius_season_cache`) and `genius` function on
   production (`docs/game-view.md`, "Season context").
2. The `genius` function from this branch (the two fixture fields). It can be
   the same deploy as step 1.
3. The desktop release.

## Analytics

Lineups: `team_page_action` with `watch_lineup` and `lineups_tab` (`tab`:
fives, pairs, players); `team_plays_viewed` with from `lineup`.
`team_page_viewed` once per open (a mount: switching views, sides or picks
isn't an open; league, season, games, library_games, keys, own_team, from), `team_page_action` (open_game, import, open_team, show_all_players,
show_all_games, watch_all, watch_key with `key`, watch_shots with `zone`,
watch_player), `team_plays_viewed` (games, plays, from: switch, watch_all,
key, shots, player; side), `teams_league_changed`, and
`search_result_opened` with kind `team`. Open teams: `team_page_viewed` with
from `open_teams`, `team_tab_closed` (via, tabs) and `team_tabs_reordered` (tabs). Collecting from Plays sends the game
view's events with surface `team_plays`.

## Checking it

- `packages/shared`: `npm test` (`league-season`, `team-keys`, `team-schedule`,
  `team-players`, `team-copy`, `teams-league`, `league-players-db`,
  `team-video`, `team-tabs`, `game-lineups`, `season-lineups`).
- Lineups headless: `P-teams` "a team's lineups over its season" answers
  each made-up game's `match` with fives (`madeUpMatch` in
  `headless/team-league.ts`, `mockLeague`'s `matches`), light and dark shots.
- Headless: `P-teams` runs on a made-up league (`headless/team-league.ts`,
  answered by `mockLeague`), and `Q-open-teams` with `I-game-tabs` (the rows
  Open games shares), plus `K-search`, `F-go-keys` and `O-game-stats`.
  The Plays tests map the test account's first Library game onto Alfa and
  answer its reads with the test video (`patchGameReads` `videoUrl`); nothing
  is written to the account but the playlist they make and delete.
- Live on staging: Basketettan Herr shows Norra and Södra; SBL Herr's order by
  Scores and Allows should mostly follow Off Rat and Def Rat on Genius's hosted
  team statistics page (the values differ: Genius counts possessions its own
  way).
