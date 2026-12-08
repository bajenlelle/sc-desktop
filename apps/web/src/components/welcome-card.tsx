"use client";

import { useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/group";
import { dismissWelcome } from "@/lib/profile-db";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";

const DESKTOP_APP_URL = "https://scoutable.se/en/download";

/**
 * First-visit welcome on /my-playlists — mainly for invited players, who
 * otherwise land on an empty feed with no explanation. Also cross-sells the
 * personal space: players can import and scout their own games in the
 * desktop app (and maybe buy a subscription there), so we never hide that
 * side of the product from them; club-only players are pointed at "Your
 * games" instead. Coaches/admins in the active org get their
 * own voice ("other coaches") and a desktop-editor pointer instead. Shares
 * the welcome_dismissed_at flag with the desktop app.
 */
export function WelcomeCard() {
  const { profile, isPlayerOnly, activeOrgRole } = useAuth();
  const t = useCopy(PLAYLISTS_COPY);
  const [hidden, setHidden] = useState(false);

  const isCoachOrAdmin = activeOrgRole === "coach" || activeOrgRole === "admin";

  if (hidden || !profile || profile.welcomeDismissedAt != null) return null;

  function handleDismiss() {
    setHidden(true);
    dismissWelcome().catch(() => {});
  }

  const link = "font-medium text-foreground underline underline-offset-2";
  const parts = isCoachOrAdmin ? t.welcomeStaff : isPlayerOnly ? t.welcomePlayer : t.welcomeMember;

  return (
    <Callout
      action={
        <Button size="icon-xs" variant="ghost" aria-label={t.dismiss} onClick={handleDismiss}>
          <X />
        </Button>
      }
    >
      <p className="font-semibold">{t.welcomeTitle}</p>
      <p className="mt-0.5 text-muted-foreground">
        {parts.before}
        {isPlayerOnly && !isCoachOrAdmin ? (
          <Link href="/my-games" className={link}>
            {parts.link}
          </Link>
        ) : (
          <a href={DESKTOP_APP_URL} target="_blank" rel="noreferrer" className={link}>
            {parts.link}
          </a>
        )}
        {parts.after}
      </p>
    </Callout>
  );
}
