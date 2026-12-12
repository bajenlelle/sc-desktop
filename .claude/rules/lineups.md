---
paths:
  - "**/packages/shared/lib/game-lineups.ts"
  - "**/packages/shared/lib/season-lineups.ts"
  - "**/components/game/stats/lineup*"
  - "**/components/team/team-lineups-section.tsx"
  - "**/src/lib/use-team-lineups.ts"
---

# Lineups

How it works: docs/game-view.md ("Lineups", in Stats) and docs/teams.md ("Lineups").

- One possession formula everywhere: `possessionsOf` in `game-box.ts`, fed per play by
  `playPossessionInputs` (the box score's own counting). A team's fives must add up to its box
  score; don't count possessions another way for lineups.
- Time on the floor: the stretch between two plays belongs to the five on the later play; a
  period's start to its first play's five, its end to its last. Plays with no five change nothing.
- One game is described, never rated: no per-100 and no ranking in the game's Stats view.
- A season rates only from a minimum (`LINEUP_MIN_POSS`, `PAIR_MIN_POSS`, `ONOFF_MIN_POSS`);
  under it Off/Def/Net are a dash and the raw +/- column speaks. Rows are never hidden for being
  unrated: real teams spread minutes over 100+ fives, so few fives ever reach the minimum.
- Every minute counts, garbage time too (Leonard, 2026-12-10). The team page lists only fives and pairs
  with five minutes together or more (`LIST_MIN_SECONDS`), with a line saying how many it left out.
- Season lineups read every played game of the team through the `genius` function's `match`
  action (server-cached), not only the coach's imports. Reads only; never write plays or games.
  Four reads out at a time as a pool, not batches (a batch waits for its slowest game), merged
  into state once a frame; photos are asked for once the season is in.
- "Closed" = played most of the last five minutes of the fourth and overtime; a close game is
  within `CLOSE_GAME_MARGIN` with five minutes left.
- Season numbers and the coach's video never mix: Watch counts games in the coach's library and
  opens Plays with the lineup pick.
