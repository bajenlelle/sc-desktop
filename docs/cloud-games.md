# Cloud games (the Basketettan pilot)

A league group's games appear in chosen coaches' desktop libraries by
themselves, synced, with their video in the cloud: no import, no file. Built
for the Blackeberg pilot (Basketettan Herr Norra, December 2026) so the
federation can feel what a Solidsport partnership would be like.

## How it fits together

1. **The job** (`scripts/cloud-games`, `.github/workflows/cloud-games.yml`,
   started every 15 minutes by Supabase, see "What starts it") lists the league channel's BasketTV replays, keeps the
   group's finished ones not yet done (`selectCloudGames`), and per game:
   - finds the Genius fixture (`matchBaskettvToGenius`: both teams, the
     closest start within three hours) and waits while it isn't COMPLETE;
   - downloads the replay in parallel byte ranges (BasketTV's subscriber
     download, `allow_download`);
   - finds the tip-off with the deployed `tipoff-detect` as the bot user (as
     the nightly job does; the hint is saved too);
   - stream-copies from the last keyframe three minutes before the tip-off,
     index first (`planTrim`, `-c copy -movflags +faststart`), so the copy
     starts just before the game and plays and seeks over HTTP at once;
   - uploads it through part URLs the function signs (the job holds no
     bucket keys);
   - searches the copy for its cuts and keeps them once for every coach
     (`cloud_game_videos.cuts` through `record_cloud_video_cuts`, read by the
     desktop with `cloud_video_facts`; also shared by fingerprint in
     `video_cut_scans`);
   - builds the match exactly as a desktop import does (`loadGeniusGame`,
     `importedMatch`, `matchRowData`, `eventRowData`), works out what the
     Games page shows about it (`librarySummary`: score, jumps, plays past the
     end; docs/game-view.md, "The Games page") and sends both to `ingest`;
   - records the outcome in `cloud_game_videos` (`record_cloud_game_video`);
   - after the run, searches up to two copies made before it kept cuts
     (`list_cloud_videos_without_cuts`), over a presigned GET from the
     function's `read_url`.
2. **The function** `supabase/functions/cloud-games`:
   - `ingest` (bot + `CLOUD_GAMES_SECRET`): one `matches` row per coach in
     the config's `recipients`, id `cloudMatchId(user, Genius match)` so a
     rerun updates in place, `video_url = cloud:<key>`, plus the plays and
     `final_score`. A coach who has set the sync keeps it. A row whose sync is
     still the job's own gets the job's `library_summary`; a coach's own sync
     gets its readings from their desktop. Every row gets the league's
     `game_marks` (timeouts and each quarter's start and end on the clock,
     `loadGeniusGame`), synced or not: a tip-off set in Details is measured
     from Q1's start there, and without it would place no play. Matches are
     owner-only (RLS), which is why every coach gets a row of their own.
   - `upload_*` (bot + secret): the multipart upload into the private bucket.
   - `read_url` (bot + secret): a presigned GET of one copy, for the job's
     search of copies made before it kept cuts.
   - `play_url` (any user): a 12-hour presigned GET for each key the caller
     has a match row for.
3. **The desktop** reads `cloud:<key>` as a third kind of video beside a path
   and an http URL (`lib/stream.ts`, `lib/cloud-video.ts`): players get the
   signed URL (`useVideoSrc`, `resolveVideoSrc`), and Clip & Ship, export and
   the re-cut after a sync change hand ffmpeg the signed URL
   (`resolveVideoInput`). A scouting report counts a cloud game's video as the
   game's own (`reportGameVideo`): its clips play in their tiles, show their
   first frame and get their posters on the shared page from the signed URL,
   as a clip from a file on the computer does. The Games row has a cloud. Cut scans, first basket
   and the tip-off suggestion skip cloud games (they would read the whole
   file; the job has synced them), and so do highlights for now. Desktops
   released before this see "Video file not found".

## Config

`app_config.cloud_games_pilot` (JSON text, `parseCloudGamesConfig`):

```json
{"enabled": true, "channel": "basketettan-herr", "group": "norra-basketettan-herr",
 "competitionId": 50039, "leagueId": "basketettan-herr", "seasonId": "2026-27",
 "stageId": "regular", "seasonStart": "2026-08-01",
 "recipients": [{"orgId": "<space>", "userId": "<coach>"}]}
```

A recipient must be a coach or admin of the space; anyone else is skipped.
Adding a coach later: add them to `recipients`, then run the workflow with
`share` and their user id in `only_user` (`npm run cloud-games -- --share
--only-user <uuid>`). A share run writes every copy already in the cloud
(`list_ready_cloud_copies`; `games` narrows it) into their library, built as the
job built it for the others, with the copy's tip-off as its sync, or unsynced
where the job found none. It downloads and uploads nothing, so the shared copy
and the other coaches' games stay as they are. Don't rerun the games with
`games` + `only_user` for this: that copies each replay again and replaces the
shared object.

## Running it

- Secrets: GitHub `CLOUD_GAMES_SECRET` beside the nightly job's
  (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `TIPOFF_BOT_*`, `BASKETTV_*`); the
  function's `CLOUD_GAMES_SECRET` (same value) and `R2_VIDEOS_*`.
- By hand: Actions → cloud-games → Run workflow (`max_games`, `games`,
  `only_user`, `tipoff`, `dry_run`, `share`: a coach added later, see above,
  `recheck_cuts`: search the copies of the
  games in `games` again for their cuts and record them, nothing else). A game whose tip-off isn't found (a
  broadcast that starts after it) still goes into the libraries, the whole
  replay and not synced: its row says Not synced and it opens on Details, where
  the coach sets the tip-off or a basket (measured from Q1's start in the copy's
  `game_marks`). `tipoff` (seconds into the replay,
  with that one game) syncs it for everyone instead. Locally: `npm run cloud-games -- --games <slug>`
  with the same env (and `WORK_DIR` with ~12 GB free).
- **What starts it.** The prod pg_cron job `cloud-games-dispatch` (at :07,
  :22, :37, :52) calls `run_cloud_games_dispatch()`, which starts the workflow
  on `main` through GitHub's workflow_dispatch API
  (`20261214100000_cloud_games_dispatch.sql`). GitHub's own `schedule` was
  dropped: it started the job once in its first day. The function does nothing
  while `cloud_games_pilot` is off or Vault has no `github_dispatch_token`: a
  fine-grained token for `bajenlelle/sc-desktop` only, Actions read and write
  (stored 2026-12-10; a copy in the keychain as `github-dispatch-token-prod`).
  When it expires, dispatching stops without an error in the app: make a new
  one and `SELECT vault.update_secret(id, '<token>') FROM vault.secrets WHERE
  name = 'github_dispatch_token';`. Check it: `cron.job_run_details` for the
  job, and `net._http_response` (204 from GitHub). A copy run longer than 15
  minutes makes the next start wait, and a third replaces the waiting one
  ("cancelled" in Actions): noise, not a failure.
- A replay is published about five minutes after BasketTV's scheduled
  `live_end_at` (start + ~3 h), not at the final buzzer: that, not the job,
  sets how soon a game appears.
