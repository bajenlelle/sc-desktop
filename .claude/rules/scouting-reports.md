---
paths:
  - "**/components/report/**"
  - "**/scouting-report*"
  - "**/src/lib/*report*"
  - "**/pages/report*.tsx"
  - "**/packages/shared/lib/*report*"
  - "**/app/r/*/**"
  - "**/reports/**"
  - "**/supabase/migrations/*report*"
  - "**/supabase/tests/*report*"
  - "**/headless/specs/*report*"
---

# Scouting reports

Loaded because you touched a report file. The full design is `docs/scouting-reports.md`
(818 lines): read the section you need, don't read it all.

## The model
- **Draft** (`packages/shared/lib/report-draft.ts`, table `scouting_report_drafts`): title,
  opponent, intro, `blocks` (sections: keys, players, actions, profile, games, custom),
  `placements`, `order`. Clip membership is derived, never stored as a list.
- **The report owns its clips**: a `playlists` row with `kind = 'report'`, hidden from
  Playlists, ⌘K, Getting started and web My highlights. Reports made earlier on a kept playlist
  stay `kind = 'playlist'` (legacy). Legacy reports are being phased out: don't extend them.
- **Published** = v1 `{header, sections[]}` built by `buildScoutingReport`, stored in
  `scouting_reports`, read by anon only through `get_scouting_report`, drawn at
  `apps/web/src/app/r/[token]/`. Players' phones get it through the recipients tables
  (`20261124100000_scouting_report_recipients.sql`).

## Invariants and gotchas
- A player's shirt number in a report is read through `shirtNumber` / `sectionPlayer`
  (`report-draft.ts`), never `section.player.number`: the coach's number lives on the section
  (`DraftSection.number`) so a stats read can't overwrite it.
- `report-drafts-db.ts` read **throws** on failure, so an edit never overwrites a draft it
  hasn't seen. Keep it that way.
- Draft ≤ 256 KB and ≤ 60 sections; a published body past the checks is `invalid_content`.
  A ~300-clip report with drawings can hit it.
- Kept reports pin `expires_at` to `'infinity'`; `reportExpiry` maps it to null.
- Triggers refuse sharing a `report` row as a playlist (`report_not_shareable`).
- Reads that players' apps share **never select `kind`**: they must work on a DB without it.
- A coach's own clip is a report clip too (`ReportItem`, key `<match>:c:<id>`): pass the clips read
  (`customClips`) to `deriveReportLayout`, `placeClips`, `reportOutline`, `buildScoutingReport`, or
  they silently drop out. Its file key is accepted by SQL from `20261217100000`.
- Staging writes are slow (0.2–11 s): saves wait for the row insert, or early edits match
  0 rows and vanish.
- Popovers inside the Add clips sheet must be `modal` to scroll (Radix Dialog scroll lock).
- `reportBaseUrl()` points at `localhost:3000` in `VITE_ENV=staging` builds.
- Web `/r` clips need `AppProviders` (Tooltip throws without it); on iOS call `play()` inside
  the tap (`flushSync`) or there's no sound.
- Mobile typecheck in a fresh worktree fails on report routes until
  `.expo/types/router.d.ts` exists (run Metro once, or copy it).
- Headless: after a native HTML5 `dragTo`, WebKit sends no more pointerdown; do native drops
  last in a spec.

- Clip notes are drawn on the picture everywhere (desktop tiles and presentation, web `/r`, phones);
  text under a clip is print-only on the web.
- The desktop presentation (`report-presenter.tsx`, `lib/report-presenter.ts` in shared) plays the
  tile's own source per clip in the window's full screen; never `[`/`]` as keys (AltGr on Nordic
  keyboards).
- "Shared by me" reads `get_my_sent_scouting_reports` (20261222100000), never `get_my_scouting_reports`,
  which leaves the owner out. An owner's read records nothing.
- Add clips from a playlist copies the playlist's trim, note, drawings and slow motion
  (`asInPlaylist`); a clip the report already has keeps the report's version.

## Rollout order
Migration → web → desktop. Mobile ships as an OTA when the fingerprint is unchanged.

## Checking it
- `npm test` in `packages/shared` (report-draft, scouting-report, report-leaders, …).
- Headless specs `R-report-*`, `R-team-report`, `S-report-*` in `apps/desktop`.
- SQL probes `supabase/tests/*report*.sh` against staging (rolled back).

## Where to read more (`docs/scouting-reports.md`)
Draft, shirt numbers → "The draft" · Reports page → "The Reports page" · Clips owned by the report, delete, legacy → "The report's clips" ·
Add clips → "Adding clips" · Section kinds → "Sections" · Desktop UI → "The desktop" ·
From a team → "Starting from a team" · Share limits, expiry, sweep → "Publishing" ·
Web page → "The page" · Phones and Seen by → "On players' phones" · Takedown →
"Taking a report down" · Tests → "Checking it".
