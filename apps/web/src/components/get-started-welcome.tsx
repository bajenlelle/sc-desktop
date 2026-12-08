"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Check, Download } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { LogoMark } from "@/components/logo";
import { ResendWelcome } from "@/components/resend-welcome";
import { TeamCrest } from "@/components/team-picker";
import { Button } from "@/components/ui/button";
import { HairlineList, HairlineRow } from "@/components/ui/hairline-list";
import { GET_STARTED_STEPS, useGetStartedProgress, type GetStartedStep } from "@/lib/get-started-progress";
import { useHandheld } from "@/lib/handheld";
import { useCopy } from "@/lib/i18n";
import { COACH_COPY } from "@/lib/i18n/messages/coach";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { useMyTeam } from "@/lib/my-team";
import { cn } from "@/lib/utils";

type Crest = { name: string; logoUrl: string | null };
type T = (typeof COACH_COPY)["sv"];

/** The round check: an empty ring until the step is done, then filled with ink. */
function StepCheck({ done }: { done: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-[22px] shrink-0 items-center justify-center rounded-full transition-colors duration-200",
        done ? "bg-foreground text-background" : "ring-[1.5px] ring-separator-strong ring-inset",
      )}
    >
      {done && <Check className="size-3.5 stroke-[3]" />}
    </span>
  );
}

/** The next step's action: the download (or the emailed link on a phone) first, then the desktop app itself. */
function StepAction({ step, handheld, t }: { step: GetStartedStep; handheld: boolean; t: T }) {
  if (step === "desktop") {
    return handheld ? (
      <ResendWelcome
        copy={{
          body: (
            <>
              {t.resendBefore}
              <span className="select-all font-medium text-foreground">scoutable.se/download</span>
              {t.resendAfter}
            </>
          ),
          button: t.resendButton,
          results: t.resendResults,
        }}
      />
    ) : (
      <div className="flex flex-col items-start gap-2">
        <Button asChild size="lg">
          <a href={t.downloadHref} target="_blank" rel="noreferrer">
            <Download />
            {t.download}
          </a>
        </Button>
        <p className="text-callout text-muted-foreground">{t.downloadNote}</p>
      </div>
    );
  }
  // Importing, sharing and inviting happen in the desktop app: a phone says
  // so, a computer opens it (any scoutable:// link only brings it forward).
  return handheld ? (
    <p className="text-callout text-muted-foreground">{t.inDesktopApp}</p>
  ) : (
    <Button asChild size="lg">
      <a href="scoutable://open">{t.openApp}</a>
    </Button>
  );
}

/**
 * Get started for a coach in their personal space: their team leads (crest
 * and name), then a checklist read from their own data (the desktop app,
 * the first game, a shared playlist, the players invited), each row saying
 * what it brings. Only the first step not done carries an action. Joining a
 * team with a code is a quiet row.
 */
export function GetStartedWelcome() {
  const t = useCopy(COACH_COPY);
  const handheld = useHandheld();
  const reduced = useReducedMotionSafe();
  const progress = useGetStartedProgress();
  const { activeOrgId } = useAuth();
  const { choices } = useMyTeam();
  const choice = choices.find((c) => c.orgId === activeOrgId && (c.team || c.unlistedTeam)) ?? choices.find((c) => c.team) ?? null;
  const team = choice?.team ?? null;
  const teamName = team?.name ?? choice?.unlistedTeam ?? null;
  const crest: Crest = { name: teamName ?? t.yourTeam, logoUrl: team?.logoUrl ?? null };

  const next = progress ? (GET_STARTED_STEPS.find((s) => !progress[s]) ?? null) : null;
  const left = progress ? GET_STARTED_STEPS.filter((s) => !progress[s]).length : null;

  return (
    <div className="space-y-10 pb-4">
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
        <div className="flex items-baseline justify-between gap-4 px-0.5 pb-3">
          <h3 className="type-title text-[20px] text-foreground">{t.checklistTitle}</h3>
          {left !== null && <span className="shrink-0 text-callout text-muted-foreground nums">{t.stepsLeft(left)}</span>}
        </div>
        <HairlineList>
          {GET_STARTED_STEPS.map((step) => {
            const done = progress?.[step] ?? false;
            const task = t.tasks[step];
            return (
              <div key={step} className="flex gap-3 px-4 py-3.5 lg:px-1">
                <span className="pt-px">
                  <StepCheck done={done} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-[17px] leading-snug font-semibold", done ? "text-muted-foreground line-through decoration-1" : "text-foreground")}>
                    {task.title}
                    <span className="sr-only">. {done ? t.stepDone : t.stepNotDone}</span>
                  </p>
                  <p className="mt-0.5 text-callout text-muted-foreground">{task.body}</p>
                  <AnimatePresence initial={false}>
                    {step === next && (
                      <motion.div
                        key="action"
                        initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        transition={springs.standard}
                        className="-mx-1 overflow-hidden px-1"
                      >
                        <div className="pt-3 pb-1">
                          <StepAction step={step} handheld={handheld} t={t} />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            );
          })}
        </HairlineList>
        {left === 0 && <p className="px-0.5 pt-3 text-callout text-muted-foreground">{t.allDone}</p>}
      </section>

      <HairlineList>
        <HairlineRow href="/onboarding" title={t.joinWithCode} chevron />
        <HairlineRow href="/profile" title={t.yourPlan} chevron />
      </HairlineList>
    </div>
  );
}
