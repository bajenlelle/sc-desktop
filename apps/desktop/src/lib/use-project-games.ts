/**
 * The games one highlight cuts from (2026-12-05): the space's own games the Highlights pages list
 * (lib/use-highlight-games.ts), and any other game the project names, read by id. An archived game, or a game in a
 * playlist the video was made from, keeps its clips in the video: archiving hides a game from Games and Add clips,
 * nothing else (CLAUDE.md, "Archived games").
 *
 * A game read this way whose video isn't a file on this computer (another coach's, the sample game's) counts as
 * missing: its clips stay in the project and are left out of what plays and renders.
 */
import { useEffect, useMemo, useState } from "react";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { listEventsForMatches, listMatchesByIds } from "@/lib/matches-db";
import { Sentry } from "@/lib/sentry";
import { isLocalPath } from "@/lib/stream";
import { probeMatches } from "@/lib/video-probe";

type Read = { game: StoredMatch; missing: boolean };

/**
 * Games read by id: only reads that found the game are kept, and only for a little while, so a moment offline, a
 * relink or a re-sync elsewhere is read again on the next visit.
 */
const read = new Map<string, Read & { at: number }>();
const KEEP_MS = 60_000;
const fresh = (id: string) => {
  const r = read.get(id);
  return !!r && Date.now() - r.at < KEEP_MS;
};

async function readGames(ids: string[]): Promise<void> {
  const rows = await listMatchesByIds(ids);
  const events = await listEventsForMatches(rows.map((m) => m.id));
  const games = rows.map((m) => ({ ...m, events: events[m.id] ?? [] }));
  const status = await probeMatches(games);
  for (const game of games) {
    const local = !!game.videoUrl && isLocalPath(game.videoUrl);
    read.set(game.id, { game, missing: !local || status.get(game.id) !== "ok", at: Date.now() });
  }
}

export function useProjectGames(
  base: { loading: boolean; games: StoredMatch[]; missingVideo: Set<string> },
  /** The games the project names (projectGameIds); null until the project is read. */
  ids: readonly string[] | null,
): { ready: boolean; games: StoredMatch[]; missingVideo: Set<string> } {
  const known = useMemo(() => new Set(base.games.map((m) => m.id)), [base.games]);
  const others = ids && !base.loading ? ids.filter((id) => !known.has(id)) : null;
  const key = others ? others.join(",") : null;
  // Asked for on this visit (found or not): what the page waits for. A game not found is left out, not kept.
  const [tried, setTried] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!key) return;
    const todo = key.split(",").filter((id) => !fresh(id));
    if (todo.length === 0) return setTried((t) => new Set([...t, ...key.split(",")]));
    let live = true;
    readGames(todo)
      .catch((err) => Sentry.captureException(err, { tags: { feature: "highlights", step: "project_games" } }))
      .finally(() => live && setTried((t) => new Set([...t, ...key.split(",")])));
    return () => {
      live = false;
    };
  }, [key]);

  const ready = !!others && others.every((id) => tried.has(id));
  const extra = ready && others ? others.flatMap((id) => (read.get(id) ? [read.get(id)!] : [])) : [];
  const extraKey = extra.map((r) => `${r.game.id}:${r.at}`).join(",");
  const games = useMemo(
    () => (extra.length ? [...base.games, ...extra.map((r) => r.game)] : base.games),
    // The reads stand for themselves once made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base.games, extraKey],
  );
  const missingVideo = useMemo(() => {
    const out = new Set(base.missingVideo);
    for (const r of extra) if (r.missing) out.add(r.game.id);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base.missingVideo, extraKey]);
  return { ready, games, missingVideo };
}
