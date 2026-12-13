import { useEffect, useMemo, useState } from "react";
import { clipsWithPlayers, playKeysOf, type SourcePlaylist } from "@scoutable/shared/lib/playlist-source";
import { playerKey } from "@scoutable/shared/lib/clip-filters";
import { playerName } from "@scoutable/shared/lib/events";
import { filterKeyOf } from "@scoutable/shared/lib/clip-composer";
import { customClipKey } from "@scoutable/shared/lib/clip-key";
import type { PlayByPlayEvent } from "@/types/match";
import { listPlaysByKeys } from "@/lib/matches-db";
import { useOwnClipsOf } from "@/lib/custom-clip-rows";

/**
 * From a player's section, which of the coach's playlists have that player's clips
 * (lib/playlist-source.ts): reads only the plays in them (`listPlaysByKeys`) and the coach's
 * own clips of their games, once per list. `players` empty reads nothing. `nameOf` names a
 * player key as the clips do; `ready` once the counts are in (or the read failed: then no
 * counts, and the list stays as it is).
 */
export function useSourcePlaylistPlayers(
  rows: readonly SourcePlaylist[],
  players: ReadonlySet<string>,
  orgId: string | null,
): { counts: ReadonlyMap<string, number>; ready: boolean; nameOf: (key: string) => string | null } {
  const on = players.size > 0 && rows.length > 0;
  const keys = useMemo(() => (on ? playKeysOf(rows) : []), [on, rows]);
  const keysId = keys.join(",");
  const gameIds = useMemo(() => (on ? [...new Set(rows.flatMap((r) => r.gameIds))] : []), [on, rows]);
  const own = useOwnClipsOf(on ? orgId : null, gameIds);

  const [plays, setPlays] = useState<{ id: string; byKey: ReadonlyMap<string, PlayByPlayEvent> } | null>(null);
  useEffect(() => {
    if (!on || keys.length === 0) return;
    let live = true;
    listPlaysByKeys(keys)
      .then((byKey) => live && setPlays({ id: keysId, byKey }))
      .catch(() => live && setPlays({ id: keysId, byKey: new Map() }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, keysId]);

  const ready = on && (keys.length === 0 || plays?.id === keysId);

  return useMemo(() => {
    const people = new Map<string, string[]>();
    const names = new Map<string, string>();
    if (ready && plays) {
      for (const [key, e] of plays.byKey) {
        const p = playerKey(e);
        if (!p) continue;
        people.set(key, [p]);
        const name = playerName(e);
        if (name && !names.has(p)) names.set(p, name);
      }
    }
    for (const clip of own) {
      const keysOfClip = clip.players.map(filterKeyOf);
      people.set(customClipKey(clip.matchId, clip.id), keysOfClip);
      clip.players.forEach((person, i) => {
        if (!names.has(keysOfClip[i]) && person.name) names.set(keysOfClip[i], person.name);
      });
    }
    const counts = ready ? clipsWithPlayers(rows, players, (k) => people.get(k)) : new Map<string, number>();
    return { counts, ready, nameOf: (key: string) => names.get(key) ?? null };
  }, [ready, plays, own, rows, players]);
}
