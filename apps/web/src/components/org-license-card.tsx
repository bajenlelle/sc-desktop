"use client";

/**
 * The club's seats and licence on /organization, for admins, as one or two
 * sentences instead of meters: "8 av 15 spelarplatser och 3 av 5
 * tränarplatser använda. Licensen gäller till 30 juni 2027." A clause turns
 * the warning colour when its seats run low or the licence nears its end,
 * and "Request renewal" (a quiet button) appears only then.
 */
import { Fragment, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { requestLicenseRenewal } from "@/lib/profile-db";
import { useCopy, useLang } from "@/lib/i18n";
import { CLUB_COPY } from "@/lib/i18n/messages/club";
import { localeOf } from "@/lib/i18n/messages/coach";
import { cn } from "@/lib/utils";
import { daysUntilExpiry, getLicenseState, seatsRunningLow } from "@scoutable/shared/lib/license-state";

interface OrgLicenseCardProps {
  orgId: string;
  coachSeatLimit: number | null;
  playerSeatLimit: number | null;
  expiresAt: string | null;
  coachCount: number;
  playerCount: number;
  className?: string;
}

export function OrgLicenseCard({
  orgId,
  coachSeatLimit,
  playerSeatLimit,
  expiresAt,
  coachCount,
  playerCount,
  className,
}: OrgLicenseCardProps) {
  const t = useCopy(CLUB_COPY);
  const { lang } = useLang();
  const [requesting, setRequesting] = useState(false);
  // Persistent inline confirmation: a toast alone is easy to miss.
  const [requested, setRequested] = useState(false);

  if (coachSeatLimit == null && playerSeatLimit == null && expiresAt == null) return null;

  const state = getLicenseState(expiresAt);
  const days = daysUntilExpiry(expiresAt);
  const expired = state === "grace" || state === "locked";

  async function handleRequestRenewal() {
    setRequesting(true);
    try {
      await requestLicenseRenewal(orgId);
      setRequested(true);
      toast.success(t.renewalToast);
    } catch (e) {
      if ((e as Error).message === "renewal_already_requested") {
        setRequested(true);
        toast.info(t.renewalAlready);
      } else {
        toast.error((e as Error).message);
      }
    } finally {
      setRequesting(false);
    }
  }

  // Players first: the seats a club runs out of.
  const seats = [
    playerSeatLimit != null && { role: "player" as const, used: playerCount, limit: playerSeatLimit },
    coachSeatLimit != null && { role: "coach" as const, used: coachCount, limit: coachSeatLimit },
  ].filter((s): s is { role: "player" | "coach"; used: number; limit: number } => !!s);

  const expiry = !expiresAt
    ? null
    : expired
      ? t.licenseExpired
      : state === "expiring" && days !== null
        ? t.licenseExpiresIn(days)
        : t.licenseUntil(new Date(expiresAt).toLocaleDateString(localeOf(lang), { day: "numeric", month: "long", year: "numeric" }));

  return (
    <section className={cn("space-y-2", className)}>
      <p className="text-body text-muted-foreground">
        {seats.length > 0 && (
          <>
            {seats.map((s, i) => {
              const low = seatsRunningLow(s.used, s.limit);
              return (
                <Fragment key={s.role}>
                  {i > 0 && t.seatsJoin}
                  <span className={cn("nums", low ? "font-semibold text-warning" : "font-medium text-foreground")}>
                    {t.seatsUsed(s.used, s.limit, s.role)}
                    {low && ` (${t.seatsLeft(Math.max(0, s.limit - s.used))})`}
                  </span>
                </Fragment>
              );
            })}
            {t.seatsTail}{" "}
          </>
        )}
        {expiry && (
          <span className={cn(expired ? "font-semibold text-destructive" : state === "expiring" && "font-semibold text-warning")}>
            {expiry}
          </span>
        )}
      </p>
      {(expired || state === "expiring") &&
        (requested ? (
          <p className="flex items-center gap-1.5 text-callout text-muted-foreground">
            <Check className="size-3.5 text-success" />
            {t.renewalRequested}
          </p>
        ) : (
          <Button size="sm" variant="ghost" className="-ml-3" disabled={requesting} onClick={handleRequestRenewal}>
            {requesting && <Loader2 className="animate-spin" />}
            {t.requestRenewal}
          </Button>
        ))}
      {expired && <p className="text-callout text-muted-foreground">{state === "grace" ? t.graceNote : t.lockedNote}</p>}
    </section>
  );
}
