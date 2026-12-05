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

type Read = { game: StoredMatch | null; missing: boolean };

/** Games read by id this session: one read per game, null for a game that can't be read. */
const read = new Map<string, Read>();

async function readGames(ids: string[]): Promise<void> {
  const rows = await listMatchesByIds(ids);
  const events = await listEventsForMatches(rows.map((m) => m.id));
  const games = rows.map((m) => ({ ...m, events: events[m.id] ?? [] }));
  const status = await probeMatches(games);
  for (const id of ids) {
    const game = games.find((m) => m.id === id) ?? null;
    const local = !!game?.videoUrl && isLocalPath(game.videoUrl);
    read.set(id, { game, missing: !game || !local || status.get(id) !== "ok" });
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
  const [, setRead] = useState(0);

  useEffect(() => {
    if (!key) return;
    const todo = key.split(",").filter((id) => !read.has(id));
    if (todo.length === 0) return;
    let live = true;
    readGames(todo)
      .catch((err) => {
        Sentry.captureException(err, { tags: { feature: "highlights", step: "project_games" } });
        for (const id of todo) if (!read.has(id)) read.set(id, { game: null, missing: true });
      })
      .finally(() => live && setRead((n) => n + 1));
    return () => {
      live = false;
    };
  }, [key]);

  const ready = !!others && others.every((id) => read.has(id));
  const extra = ready && others ? others.flatMap((id) => (read.get(id)?.game ? [read.get(id)!] : [])) : [];
  const extraKey = extra.map((r) => r.game!.id).join(",");
  const games = useMemo(
    () => (extra.length ? [...base.games, ...extra.map((r) => r.game!)] : base.games),
    // The reads stand for themselves once made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base.games, extraKey],
  );
  const missingVideo = useMemo(() => {
    const out = new Set(base.missingVideo);
    for (const r of extra) if (r.missing) out.add(r.game!.id);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base.missingVideo, extraKey]);
  return { ready, games, missingVideo };
}
