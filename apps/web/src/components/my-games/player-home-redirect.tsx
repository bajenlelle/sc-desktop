"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-context";

/**
 * On /get-started: a player in their personal space belongs on "Your games".
 * Covers old links and the role prompt (answering "Player" there moves them on).
 */
export function PlayerHomeRedirect() {
  const { profile, profileLoading, activeOrgIsPersonal, isPlayerOnly } = useAuth();
  const router = useRouter();
  const player = profile?.declaredRole === "player";
  useEffect(() => {
    if (!profileLoading && player && activeOrgIsPersonal && !isPlayerOnly) router.replace("/my-games");
  }, [profileLoading, player, activeOrgIsPersonal, isPlayerOnly, router]);
  return null;
}
