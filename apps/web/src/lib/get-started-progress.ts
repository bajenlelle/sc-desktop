"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { currentUserId } from "@scoutable/shared/lib/current-user";
import { listMyDevices } from "@scoutable/shared/lib/devices-db";
import { countOwnImports } from "@scoutable/shared/lib/matches-db";

/**
 * The personal space's first steps (Get started shows only there): the
 * desktop app, a first game, a playlist of one's own, and exporting it.
 * Sharing and inviting players belong to club spaces, so they aren't here.
 */
export type GetStartedStep = "desktop" | "import" | "playlist" | "export";
export const GET_STARTED_STEPS: readonly GetStartedStep[] = ["desktop", "import", "playlist", "export"];
/**
 * The steps the web can tell are done. An export is made on the computer and
 * leaves nothing in the database, so step 4 is shown but never ticked or counted.
 */
export const TRACKED_STEPS = ["desktop", "import", "playlist"] as const;
export type TrackedStep = (typeof TRACKED_STEPS)[number];

export type GetStartedProgress = Record<TrackedStep, boolean>;

/** Whether the coach has a playlist of their own in this space (a scouting report's clips don't count). */
async function hasOwnPlaylist(orgId: string | null): Promise<boolean> {
  const supabase = createClient();
  const uid = await currentUserId(supabase);
  if (!uid) return false;
  let query = supabase
    .from("playlists")
    .select("id", { count: "exact", head: true })
    .eq("user_id", uid)
    .or("kind.is.null,kind.neq.report");
  if (orgId) query = query.eq("org_id", orgId);
  const { count, error } = await query;
  return !error && (count ?? 0) > 0;
}

/**
 * The coach's Get started checklist, read from their own data on every visit
 * (nothing is stored per step, so it stays true across devices): the desktop
 * app = a desktop sign-in in `user_devices`; the first game = a row in
 * `import_log` (the sample game never counts); a playlist = one of theirs in
 * this space. The device registry is younger than some accounts, so a later
 * step done also checks the desktop step: nothing is imported without it. A
 * failed read counts as not done. Null until the reads answer.
 */
export function useGetStartedProgress(orgId: string | null): GetStartedProgress | null {
  const [progress, setProgress] = useState<GetStartedProgress | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    Promise.all([
      listMyDevices(supabase)
        .then((devices) => devices.some((d) => d.app === "desktop"))
        .catch(() => false),
      countOwnImports(supabase).then((n) => (n ?? 0) > 0).catch(() => false),
      hasOwnPlaylist(orgId).catch(() => false),
    ]).then(([desktopSeen, imported, playlist]) => {
      if (cancelled) return;
      setProgress({ desktop: desktopSeen || imported || playlist, import: imported, playlist });
    });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  return progress;
}
