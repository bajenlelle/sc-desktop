"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Check, Download, Loader2, Mail } from "lucide-react";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";
import { useAuth } from "@/components/auth-context";
import { LogoMark } from "@/components/logo";
import { ProfileRow } from "@/components/profile-rows";
import { TeamCrest } from "@/components/team-picker";
import { Button } from "@/components/ui/button";
import { HairlineList } from "@/components/ui/hairline-list";
import { trackEvent } from "@/lib/analytics";
import { GET_STARTED_STEPS, TRACKED_STEPS, useGetStartedProgress, type GetStartedProgress, type GetStartedStep } from "@/lib/get-started-progress";
import { useHandheld } from "@/lib/handheld";
import { useCopy } from "@/lib/i18n";
import { COACH_COPY } from "@/lib/i18n/messages/coach";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { useMyTeam } from "@/lib/my-team";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type Crest = { name: string; logoUrl: string | null };
type T = (typeof COACH_COPY)["sv"];
type ResendResult = "sent" | "too_soon" | "disabled" | "error";

/**
 * On a phone: email the download link now, with the address to type on a
 * computer as one line under the button. The automatic welcome is held a few
 * minutes (20261122100000_welcome_hold_3_minutes), so this never claims it has
 * already gone out.
 */
function EmailLinkAction({ t }: { t: T }) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ResendResult | null>(null);

  async function send() {
    setPending(true);
    let next: ResendResult;
    try {
      const { data, error } = await createClient().rpc("resend_welcome_email");
      next = error ? "error" : data === "sent" || data === "too_soon" || data === "disabled" ? data : "error";
    } catch {
      next = "error";
    }
    setResult(next);
    setPending(false);
    trackEvent("welcome_link_resent", { result: next });
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button onClick={send} disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Mail />}
        {t.resendButton}
      </Button>
      <p className="text-callout text-muted-foreground">
        {t.orOpenBefore}
        <span className="select-all font-medium text-foreground">scoutable.se/download</span>
        {t.orOpenAfter}
      </p>
      {result && (
        <p role="status" className="text-callout text-foreground">
          {t.resendResults[result]}
        </p>
      )}
    </div>
  );
}

/** The next step's action: the download (the emailed link on a phone) first, then the desktop app itself. */
function StepAction({ step, handheld, t }: { step: GetStartedStep; handheld: boolean; t: T }) {
  if (step === "desktop") {
    return handheld ? (
      <EmailLinkAction t={t} />
    ) : (
      <div className="flex flex-col items-start gap-2">
        <Button asChild>
          <a href={t.downloadHref} target="_blank" rel="noreferrer">
            <Download />
            {t.download}
          </a>
        </Button>
        <p className="text-callout text-muted-foreground">{t.downloadNote}</p>
      </div>
    );
  }
  // Importing, making a playlist and exporting happen in the desktop app: a phone says
  // so, a computer opens it (any scoutable:// link only brings it forward).
  return handheld ? (
    <p className="text-callout text-muted-foreground">{t.inDesktopApp}</p>
  ) : (
    <Button asChild>
      <a href="scoutable://open">{t.openApp}</a>
    </Button>
  );
}

/** A step still to do: its big number, its title and one line, and a picture of it from the app. */
function OpenStep({ step, index, isNext, handheld, t }: { step: GetStartedStep; index: number; isNext: boolean; handheld: boolean; t: T }) {
  const task = t.tasks[step];
  return (
    <div className="grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-x-3.5 px-4 py-5 sm:grid-cols-[2.75rem_minmax(0,1fr)_auto] sm:gap-x-5 lg:px-1">
      <span aria-hidden className="type-hero -mt-0.5 text-[56px] text-foreground sm:text-[64px]">
        {index + 1}
      </span>
      <div className="min-w-0 self-center">
        <p className="text-[18px] leading-snug font-semibold text-foreground">
          {task.title}
          <span className="sr-only">. {t.stepNotDone}</span>
        </p>
        <p className="mt-1 text-callout text-muted-foreground">{task.body}</p>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small still from our own app, already sized */}
      <img
        src={`/get-started/${step}.jpg`}
        alt=""
        width={144}
        height={108}
        loading="lazy"
        className="aspect-[4/3] w-[112px] self-start rounded-[12px] bg-fill-2 object-cover ring-1 ring-separator sm:w-[144px]"
      />
      {isNext && (
        <div className="col-span-2 col-start-2 pt-4">
          <StepAction step={step} handheld={handheld} t={t} />
        </div>
      )}
    </div>
  );
}

/** A finished step folds to one line: the check and the struck-through title. */
function DoneStep({ step, t }: { step: GetStartedStep; t: T }) {
  return (
    <div className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-3.5 px-4 py-3 sm:grid-cols-[2.75rem_minmax(0,1fr)] sm:gap-x-5 lg:px-1">
      <span aria-hidden className="flex size-[22px] items-center justify-center rounded-full bg-foreground text-background">
        <Check className="size-3.5 stroke-[3]" />
      </span>
      <p className="text-[15px] text-muted-foreground line-through decoration-1">
        {t.tasks[step].title}
        <span className="sr-only">. {t.stepDone}</span>
      </p>
    </div>
  );
}

/**
 * Get started for a coach in their personal space: their team leads (crest
 * and name), then how far they are and the steps: the desktop app, the first
 * game and a playlist, read from their own data, and exporting it, which the
 * web can't see (shown, never ticked or counted). Sharing and inviting belong
 * to club spaces. A step still to do is a big number, a short line and a
 * picture from the app; a finished one folds to a line. Only the first step
 * not done carries an action. Joining with a code and the plan are quiet rows
 * at the end.
 */
export function GetStartedWelcome() {
  const handheld = useHandheld();
  const { activeOrgId } = useAuth();
  const progress = useGetStartedProgress(activeOrgId ?? null);
  const { choices } = useMyTeam();
  const choice = choices.find((c) => c.orgId === activeOrgId && (c.team || c.unlistedTeam)) ?? choices.find((c) => c.team) ?? null;
  const team = choice?.team ?? null;
  return (
    <GetStartedView
      team={team}
      teamName={team?.name ?? choice?.unlistedTeam ?? null}
      progress={progress}
      handheld={handheld}
    />
  );
}

/** The page itself, from what GetStartedWelcome reads: the team, the progress (null while it loads) and the device. */
export function GetStartedView({
  team,
  teamName,
  progress,
  handheld,
}: {
  team: Pick<LeagueTeam, "name" | "logoUrl" | "leagueName"> | null;
  teamName: string | null;
  progress: GetStartedProgress | null;
  handheld: boolean;
}) {
  const t = useCopy(COACH_COPY);
  const reduced = useReducedMotionSafe();
  const crest: Crest = { name: teamName ?? t.yourTeam, logoUrl: team?.logoUrl ?? null };

  // Export is never known to be done, so it is the next step once the others are.
  const isDone = (s: GetStartedStep) => s !== "export" && !!progress?.[s];
  const next = progress ? (GET_STARTED_STEPS.find((s) => !isDone(s)) ?? null) : null;
  const doneCount = progress ? TRACKED_STEPS.filter((s) => progress[s]).length : 0;

  return (
    <div className="space-y-9 pb-4">
      {/* The one entrance on this page: the team (or Scoutable) rises into place. */}
      <motion.section
        key={teamName ?? "welcome"}
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={springs.gentle}
        className="flex items-center gap-4 pt-2"
      >
        {teamName ? (
          <TeamCrest team={crest} size={72} />
        ) : (
          <LogoMark className="size-[72px] shrink-0 rounded-[16px] ring-1 ring-separator" />
        )}
        <div className="min-w-0">
          <p className="text-subheadline font-semibold text-muted-foreground">{teamName ? t.yourTeam : t.welcome}</p>
          <h2 className="type-title text-[clamp(28px,7vw,34px)] text-foreground [overflow-wrap:anywhere]">{teamName ?? "Scoutable"}</h2>
          <p className="mt-1 truncate text-callout text-muted-foreground">{team?.leagueName ?? (teamName ? null : t.welcomeBody)}</p>
        </div>
      </motion.section>

      <section>
        <div className="flex items-baseline justify-between gap-4 px-0.5">
          <h3 className="type-title text-[22px] text-foreground">{t.checklistTitle}</h3>
          {progress && (
            <span className="shrink-0 text-callout font-medium text-muted-foreground nums">
              {t.progress(doneCount, TRACKED_STEPS.length)}
            </span>
          )}
        </div>
        <div aria-hidden className="mt-3 flex gap-1.5 px-0.5">
          {/* Filled from the left, as many as are done, whichever steps they were. */}
          {TRACKED_STEPS.map((step, i) => (
            <span
              key={step}
              className={cn("h-1 flex-1 rounded-full transition-colors duration-300", i < doneCount ? "bg-foreground" : "bg-fill-3")}
            />
          ))}
        </div>

        {/* The steps wait for the reads, so a done step never shows as open and then folds. */}
        <div className={cn("mt-5", !progress && "min-h-[22rem]")}>
          {progress && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2, ease: "easeOut" }}>
              <HairlineList>
                {GET_STARTED_STEPS.map((step, i) =>
                  isDone(step) ? (
                    <DoneStep key={step} step={step} t={t} />
                  ) : (
                    <OpenStep key={step} step={step} index={i} isNext={step === next} handheld={handheld} t={t} />
                  ),
                )}
              </HairlineList>
            </motion.div>
          )}
        </div>
      </section>

      <HairlineList>
        <ProfileRow label={t.joinWithCode} href="/onboarding" chevron />
        <ProfileRow label={t.yourPlan} href="/profile" chevron />
      </HairlineList>
    </div>
  );
}
