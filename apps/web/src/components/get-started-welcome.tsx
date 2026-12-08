"use client";

import { motion } from "framer-motion";
import { Download } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { LogoMark } from "@/components/logo";
import { ResendWelcome } from "@/components/resend-welcome";
import { TeamCrest } from "@/components/team-picker";
import { Button } from "@/components/ui/button";
import { HairlineList, HairlineRow } from "@/components/ui/hairline-list";
import { useHandheld } from "@/lib/handheld";
import { useCopy } from "@/lib/i18n";
import { COACH_COPY } from "@/lib/i18n/messages/coach";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { useMyTeam } from "@/lib/my-team";

type Crest = { name: string; logoUrl: string | null };
type T = (typeof COACH_COPY)["sv"];

/** A slice of the app as it will look: real rows on the page's own ground, lifted a little off it. */
function Slice({ children }: { children: React.ReactNode }) {
  return (
    <div aria-hidden className="mt-3 divide-y divide-separator overflow-hidden rounded-[14px] bg-background shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_28px_-18px_rgba(0,0,0,0.35)] ring-1 ring-separator select-none">
      {children}
    </div>
  );
}

function SliceRow({ leading, title, subtitle, trailing }: { leading: React.ReactNode; title: React.ReactNode; subtitle?: React.ReactNode; trailing?: React.ReactNode }) {
  return (
    <div className="flex min-h-[52px] items-center gap-3 px-3.5 py-2">
      <span className="flex shrink-0 items-center">{leading}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-semibold text-foreground">{title}</span>
        {subtitle && <span className="truncate text-callout text-muted-foreground">{subtitle}</span>}
      </span>
      {trailing && <span className="shrink-0 text-callout text-muted-foreground">{trailing}</span>}
    </div>
  );
}

/** Step 1: the game as it lands in the library, the two crests together. */
function GameSlice({ team, league, t }: { team: Crest; league: string | null; t: T }) {
  return (
    <Slice>
      <SliceRow
        leading={
          <span className="flex -space-x-2">
            <TeamCrest team={team} size={30} />
            <span className="rounded-full ring-2 ring-background">
              <TeamCrest team={{ name: t.opponent, logoUrl: null }} size={30} />
            </span>
          </span>
        }
        title={`${team.name} – ${t.opponent}`}
        subtitle={[league, t.gameMeta].filter(Boolean).join(" · ")}
      />
    </Slice>
  );
}

/** Step 2: the clips the play-by-play made, each with its clock. */
function ClipsSlice({ team, t }: { team: Crest; t: T }) {
  return (
    <Slice>
      {t.sampleClips.map((c) => (
        <SliceRow
          key={c.clock}
          leading={<TeamCrest team={team} size={24} />}
          title={c.label}
          subtitle={c.who}
          trailing={
            <span className="font-[family-name:var(--font-display)] text-[17px] font-bold text-foreground tabular-nums [font-stretch:75%]">
              {c.clock}
            </span>
          }
        />
      ))}
    </Slice>
  );
}

/** Step 3: a playlist on its way to the team. */
function ShareSlice({ team, t }: { team: Crest; t: T }) {
  return (
    <Slice>
      <SliceRow
        leading={
          <span className="flex h-9 w-14 items-end justify-end rounded-md bg-[#161b24] p-1 text-[10px] font-semibold text-white tabular-nums">
            0:48
          </span>
        }
        title={t.samplePlaylist}
        subtitle={t.clipsN(14)}
        trailing={
          <span className="flex items-center gap-1.5">
            <TeamCrest team={team} size={20} />
            <span className="hidden sm:inline">{t.sharedWith(team.name)}</span>
          </span>
        }
      />
    </Slice>
  );
}

/**
 * Get started for a coach in their personal space: their team leads (crest
 * and name), then the first game as three real steps with a slice of the app
 * for each, then the one action: the desktop download on a computer, the
 * emailed link on a phone or tablet. Joining a team with a code is a quiet row.
 */
export function GetStartedWelcome() {
  const t = useCopy(COACH_COPY);
  const handheld = useHandheld();
  const reduced = useReducedMotionSafe();
  const { activeOrgId } = useAuth();
  const { choices } = useMyTeam();
  const choice = choices.find((c) => c.orgId === activeOrgId && (c.team || c.unlistedTeam)) ?? choices.find((c) => c.team) ?? null;
  const team = choice?.team ?? null;
  const teamName = team?.name ?? choice?.unlistedTeam ?? null;
  const crest: Crest = { name: teamName ?? t.yourTeam, logoUrl: team?.logoUrl ?? null };

  return (
    <div className="space-y-12 pb-4">
      {/* The one entrance on this page: the team (or Scoutable) rises into place. */}
      <motion.section
        key={teamName ?? "welcome"}
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={springs.gentle}
        className="flex items-center gap-4 pt-2"
      >
        {teamName ? (
          <TeamCrest team={crest} size={76} />
        ) : (
          <LogoMark className="size-[76px] shrink-0 rounded-[18px] shadow-sm ring-1 ring-black/5" />
        )}
        <div className="min-w-0">
          <p className="text-subheadline font-semibold text-muted-foreground">{teamName ? t.yourTeam : t.welcome}</p>
          <h2 className="font-[family-name:var(--font-display)] text-[clamp(32px,8vw,44px)] leading-[0.95] font-extrabold tracking-[-0.01em] text-foreground [font-stretch:75%] [overflow-wrap:anywhere]">
            {teamName ?? "Scoutable"}
          </h2>
          <p className="mt-1 truncate text-callout text-muted-foreground">{team?.leagueName ?? (teamName ? null : t.welcomeBody)}</p>
        </div>
      </motion.section>

      <section>
        <h3 className="font-[family-name:var(--font-display)] text-[28px] leading-[1.02] font-bold tracking-[-0.005em] text-foreground [font-stretch:80%]">
          {t.firstGame}
        </h3>
        <ol className="mt-6 space-y-9">
          {t.steps.map((step, i) => (
            <li key={step.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3">
              <span
                aria-hidden
                className="font-[family-name:var(--font-display)] text-[40px] leading-[0.8] font-black text-muted-foreground/45 tabular-nums [font-stretch:62%]"
              >
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-[17px] leading-snug font-semibold text-foreground">{step.title}</p>
                <p className="mt-1 text-body text-muted-foreground">{step.body}</p>
                {i === 0 && <GameSlice team={crest} league={team?.leagueName ?? null} t={t} />}
                {i === 1 && <ClipsSlice team={crest} t={t} />}
                {i === 2 && <ShareSlice team={crest} t={t} />}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col items-start gap-3">
        {handheld ? (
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
          <>
            <Button asChild size="lg" className="w-full sm:w-auto">
              <a href={t.downloadHref} target="_blank" rel="noreferrer">
                <Download />
                {t.download}
              </a>
            </Button>
            <p className="max-w-md text-callout text-muted-foreground">{t.downloadNote}</p>
          </>
        )}
      </section>

      <HairlineList>
        <HairlineRow href="/onboarding" title={t.joinWithCode} chevron />
        <HairlineRow href="/profile" title={t.yourPlan} chevron />
      </HairlineList>
    </div>
  );
}
