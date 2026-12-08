"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { PersonAvatar } from "@/components/person-avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HairlineList, HairlineRow, SectionLabel } from "@/components/ui/hairline-list";
import { listOrgInvites, resendOrgInvite, revokeOrgInvite } from "@/lib/profile-db";
import { useCopy, useLang } from "@/lib/i18n";
import { CLUB_COPY, inviteDaysLeft } from "@/lib/i18n/messages/club";
import { formatAgo } from "@/lib/i18n/messages/coach";
import { cn } from "@/lib/utils";
import { canManageInvite, pendingEmailInvites } from "@scoutable/shared/lib/pending-invites";
import type { OrgInvite, OrgTeam } from "@scoutable/shared/types/org";

const COLLAPSED_COUNT = 5;

/**
 * Emailed invites nobody has accepted yet, under the members: each address
 * as a row with its initials, who it invites and when it runs out.
 * Refreshes on org-setup-changed, which the invite dialog fires after every send.
 */
export function PendingInvites({
  orgId,
  orgTeams,
  isAdmin,
}: {
  orgId: string;
  orgTeams: OrgTeam[];
  isAdmin: boolean;
}) {
  const t = useCopy(CLUB_COPY);
  const { lang } = useLang();
  const [invites, setInvites] = useState<OrgInvite[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(() => {
    listOrgInvites(orgId)
      .then((all) => setInvites(pendingEmailInvites(all)))
      .catch(() => setInvites([]));
  }, [orgId]);

  useEffect(() => {
    load();
    window.addEventListener("org-setup-changed", load);
    return () => window.removeEventListener("org-setup-changed", load);
  }, [load]);

  async function act(invite: OrgInvite, action: "resend" | "revoke") {
    setBusyId(invite.id);
    try {
      if (action === "resend") {
        await resendOrgInvite(invite.id);
        toast.success(t.resent(invite.email ?? ""));
      } else {
        await revokeOrgInvite(invite.id);
        toast.success(t.withdrawn(invite.email ?? ""));
      }
      window.dispatchEvent(new CustomEvent("org-setup-changed"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  if (invites.length === 0) return null;

  const shown = showAll ? invites : invites.slice(0, COLLAPSED_COUNT);
  const teamName = (id: string | null) => orgTeams.find((team) => team.id === id)?.name ?? null;

  function expiryOf(expiresAt: string | null): { text: string; expired: boolean } {
    const days = inviteDaysLeft(expiresAt);
    if (days === null) return { text: t.noExpiry, expired: false };
    if (days < 0) return { text: t.expired, expired: true };
    return { text: days === 0 ? t.expiresToday : t.expiresIn(days), expired: false };
  }

  return (
    <section>
      <SectionLabel
        title={
          <>
            {t.pendingTitle} <span className="font-normal nums">{invites.length}</span>
          </>
        }
        trailing={
          invites.length > COLLAPSED_COUNT && (
            <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setShowAll((v) => !v)}>
              {showAll ? t.showFewer : t.showAll(invites.length)}
            </Button>
          )
        }
      />
      <HairlineList>
        {shown.map((invite) => {
          const expiry = expiryOf(invite.expiresAt);
          const ago = formatAgo(invite.createdAt, lang);
          const role = t.role[invite.role];
          return (
            <HairlineRow
              key={invite.id}
              leading={<PersonAvatar name={invite.email} className="size-10" />}
              title={invite.email}
              subtitle={
                <>
                  {[role, teamName(invite.teamId), ago && t.sentAgo(ago)].filter(Boolean).join(" · ")}
                  {" · "}
                  <span className={cn(expiry.expired && "text-destructive")}>{expiry.text}</span>
                </>
              }
              trailing={
                canManageInvite(invite, isAdmin) &&
                (busyId === invite.id ? (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon-xs" variant="ghost" aria-label={t.actionsFor(invite.email ?? "")}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => void act(invite, "resend")}>{t.resendInvite}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                        onSelect={() => void act(invite, "revoke")}
                      >
                        {t.withdrawInvite}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ))
              }
            />
          );
        })}
      </HairlineList>
    </section>
  );
}
