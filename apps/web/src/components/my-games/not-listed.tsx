"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Download, Loader2, Mail, Search } from "lucide-react";
import { TeamCrest } from "@/components/team-picker";
import { Button } from "@/components/ui/button";
import { HairlineList, HairlineRow } from "@/components/ui/hairline-list";
import { trackEvent } from "@/lib/analytics";
import { useHandheld } from "@/lib/handheld";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { useMyTeam } from "@/lib/my-team";
import type { PlayerCopy } from "@/lib/player-copy";
import { createClient } from "@/lib/supabase/client";

type Result = "sent" | "too_soon" | "disabled" | "error";

/**
 * My games for a player who skipped "Who are you?" (not in the league's list:
 * another league, a new signing). The page still gives them their games: the
 * desktop app clips any game video. One hero line, the three things they will
 * do, each with a still from the app, the one ink action (the download on a
 * computer, the link by email on a phone), and the list again, under their
 * team's crest when they chose one.
 */
export function NotListed({ t, onLookAgain }: { t: PlayerCopy; onLookAgain: () => void }) {
  const reduced = useReducedMotionSafe();
  const handheld = useHandheld();
  const { choices } = useMyTeam();
  const team = choices.find((c) => c.team)?.team ?? null;
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function emailLink() {
    setPending(true);
    let next: Result;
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
    <div className="space-y-8 pt-2 pb-4">
      {/* The one entrance on the page: the hero line rises into place. */}
      <motion.section
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={springs.gentle}
      >
        <p className="text-subheadline font-semibold text-muted-foreground">{t.notFoundHeader}</p>
        <h2 className="type-hero mt-2 text-[clamp(44px,13vw,64px)] leading-[0.92] text-foreground uppercase [text-wrap:balance] [word-spacing:0.08em]">
          {t.notListedHero}
        </h2>
        <p className="mt-3 max-w-md text-body text-muted-foreground">{t.notListedLine}</p>
      </motion.section>

      <HairlineList>
        {t.notListedSteps.map((step) => (
          <HairlineRow
            key={step.image}
            className="py-3"
            leading={
              // eslint-disable-next-line @next/next/no-img-element -- a small still from our own app, already sized
              <img
                src={`/get-started/${step.image}.jpg`}
                alt=""
                width={144}
                height={108}
                loading="lazy"
                className="aspect-[4/3] w-[88px] rounded-[12px] bg-fill-2 object-cover ring-1 ring-separator sm:w-[112px]"
              />
            }
            title={step.title}
            subtitle={step.body}
          />
        ))}
      </HairlineList>

      <div className="space-y-2">
        {handheld ? (
          <Button size="xl" className="w-full" onClick={emailLink} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Mail />}
            {t.emailLink}
          </Button>
        ) : (
          <Button asChild size="xl" className="w-full">
            <a
              href={t.downloadUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => trackEvent("download_clicked", { placement: "web_my_games_not_listed" })}
            >
              <Download />
              {t.download}
            </a>
          </Button>
        )}
        <p role="status" className="text-center text-callout text-muted-foreground">
          {result ? t.emailResult[result] : handheld ? t.emailLinkBody : t.notListedFree}
        </p>
      </div>

      <HairlineList>
        <HairlineRow
          onClick={onLookAgain}
          chevron
          leading={
            team ? (
              <TeamCrest team={team} size={40} />
            ) : (
              <span className="flex size-10 items-center justify-center rounded-full bg-fill-1 text-muted-foreground">
                <Search className="size-[18px]" />
              </span>
            )
          }
          title={t.claimAgain}
          subtitle={t.claimAgainMeta}
        />
      </HairlineList>
    </div>
  );
}
