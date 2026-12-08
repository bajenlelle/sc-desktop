"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { currentUserId } from "@scoutable/shared/lib/current-user";
import { listMyDevices } from "@scoutable/shared/lib/devices-db";
import { countOwnImports } from "@scoutable/shared/lib/matches-db";
import { hasSharedAnyPlaylist } from "@scoutable/shared/lib/playlists-db";

export type GetStartedStep = "desktop" | "import" | "share" | "invite";
export const GET_STARTED_STEPS: readonly GetStartedStep[] = ["desktop", "import", "share", "invite"];

export type GetStartedProgress = Record<GetStartedStep, boolean>;

/**
 * Whether the coach invited a player anywhere: an emailed invite or a copied
 * invite link with the player role, the same signal as the club setup
 * checklist (`org-setup.ts`). An invite row alone doesn't count: the invite
 * dialog makes one as it opens.
 */
async function hasInvitedPlayers(): Promise<boolean> {
  const supabase = createClient();
  const uid = await currentUserId(supabase);
  if (!uid) return false;
  const { count, error } = await supabase
    .from("org_invites")
    .select("id", { count: "exact", head: true })
    .eq("created_by", uid)
    .eq("role", "player")
    .or("email.not.is.null,copied_at.not.is.null");
  return !error && (count ?? 0) > 0;
}

/**
 * The coach's Get started checklist, read from their own data on every visit
 * (nothing is stored per step, so it stays true across devices):
 * the desktop app = a desktop sign-in in `user_devices`; the first game = a
 * row in `import_log` (the sample game never counts); a shared playlist = a
 * playlist of theirs shared with a team or a person; the players = a player
 * invite they sent or copied. The device registry is younger than some
 * accounts, so a later step done also checks the desktop step: nothing is
 * imported or shared without it. A failed read counts as not done.
 * Null until the reads answer.
 */
export function useGetStartedProgress(): GetStartedProgress | null {
  const [progress, setProgress] = useState<GetStartedProgress | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    Promise.all([
      listMyDevices(supabase)
        .then((devices) => devices.some((d) => d.app === "desktop"))
        .catch(() => false),
      countOwnImports(supabase).then((n) => (n ?? 0) > 0).catch(() => false),
      hasSharedAnyPlaylist(supabase).catch(() => false),
      hasInvitedPlayers().catch(() => false),
    ]).then(([desktopSeen, imported, shared, invited]) => {
      if (cancelled) return;
      setProgress({ desktop: desktopSeen || imported || shared, import: imported, share: shared, invite: invited });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return progress;
}
