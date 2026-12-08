"use client";

import { useEffect, useState } from "react";
import { getMyPlayer, type MyPlayer } from "@scoutable/shared/lib/my-player-db";
import { fetchPlayerPhotos } from "@scoutable/shared/lib/player-photos";
import { createClient } from "@/lib/supabase/client";

export interface MyLeaguePlayer {
  player: MyPlayer;
  /** The league photo's media key, or null when the league has none. */
  photoKey: string | null;
}

/**
 * Who the signed-in account is in the league's roster (my_players) and their
 * league photo, or null for a coach or a player who hasn't picked themself.
 * Profile shows them as the league does; the watch view marks their own plays.
 */
export function useMyLeaguePlayer(userId: string | null | undefined): MyLeaguePlayer | null {
  const [mine, setMine] = useState<{ userId: string; value: MyLeaguePlayer | null } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const supabase = createClient();
    getMyPlayer(supabase)
      .then(async (player) => {
        if (!player) {
          if (!cancelled) setMine({ userId, value: null });
          return;
        }
        const photos = await fetchPlayerPhotos(supabase, [player.personId]).catch(() => new Map<string, string>());
        if (!cancelled) setMine({ userId, value: { player, photoKey: photos.get(player.personId) ?? null } });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);
  return mine && mine.userId === userId ? mine.value : null;
}
