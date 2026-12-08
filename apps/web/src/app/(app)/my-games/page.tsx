"use client";

import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Loader2 } from "lucide-react";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { FocusedStep } from "@/components/ui/focused-step";
import { ClaimPlayer } from "@/components/my-games/claim-player";
import { ClaimDone } from "@/components/my-games/claim-done";
import { FIRST_RUN_STEPS } from "@/components/team-step";
import { MyGamesList } from "@/components/my-games/my-games-list";
import { createClient } from "@/lib/supabase/client";
import { usePlayerLang } from "@/lib/player-copy";
import { useCopy } from "@/lib/i18n";
import { ONBOARDING_COPY } from "@/lib/i18n/messages/onboarding";
import { Button } from "@/components/ui/button";
import { getMyPlayer, type MyPlayer } from "@scoutable/shared/lib/my-player-db";

/**
 * A player's own games: who they are in the league (my_players), then their
 * season with their line from the public box scores. No video and no import
 * allowance: it shows what the league already publishes about them, and the
 * way to get clips. Claiming is the first run's last step, so it is a
 * focused step, not a page with a list.
 */
export default function MyGamesPage() {
  const { lang, t } = usePlayerLang();
  const o = useCopy(ONBOARDING_COPY);
  const [mine, setMine] = useState<MyPlayer | null | undefined>(undefined);
  const [changing, setChanging] = useState(false);
  const [done, setDone] = useState<{ name: string; photoUrl: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getMyPlayer(createClient()).then((p) => {
      if (!cancelled) setMine(p);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (mine !== undefined && (mine === null || changing)) {
    const firstRun = mine === null;
    // The progress line only when this is the end of a first run that started in this tab.
    let steps = 0;
    try {
      steps = Number(sessionStorage.getItem(FIRST_RUN_STEPS)) || 0;
    } catch {
      // Storage blocked: no progress line.
    }
    return (
      <FocusedStep
        step={firstRun && steps > 1 ? steps : undefined}
        steps={firstRun && steps > 1 ? steps : undefined}
        onBack={firstRun ? undefined : () => setChanging(false)}
        backLabel={o.back}
        title={t.claimTitle}
        subtitle={t.claimBody}
      >
        <ClaimPlayer
          t={t}
          changing={!firstRun}
          onClaimed={(p, photoUrl) => {
            if (firstRun) setDone({ name: p.name, photoUrl });
            setMine(p);
            setChanging(false);
          }}
        />
      </FocusedStep>
    );
  }

  return (
    <Page width="narrow">
      <Toolbar
        title={mine === undefined ? "" : t.gamesTitle}
        inline
        actions={
          mine ? (
            <Button variant="ghost" size="sm" onClick={() => setChanging(true)}>
              {t.notYou}
            </Button>
          ) : undefined
        }
      />
      <PageContent className="space-y-7">
        <div lang={lang}>
          {mine === undefined || mine === null ? (
            <div className="flex justify-center py-16">
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
            </div>
          ) : (
            <MyGamesList player={mine} t={t} lang={lang} />
          )}
        </div>
      </PageContent>
      <AnimatePresence>
        {done && <ClaimDone t={t} name={done.name} photoUrl={done.photoUrl} onContinue={() => setDone(null)} />}
      </AnimatePresence>
    </Page>
  );
}
