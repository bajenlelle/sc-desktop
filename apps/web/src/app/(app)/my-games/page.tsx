"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { ClaimPlayer } from "@/components/my-games/claim-player";
import { MyGamesList } from "@/components/my-games/my-games-list";
import { createClient } from "@/lib/supabase/client";
import { usePlayerLang } from "@/lib/player-copy";
import { displayFont } from "@/lib/display-font";
import { Button } from "@/components/ui/button";
import { getMyPlayer, type MyPlayer } from "@scoutable/shared/lib/my-player-db";

/**
 * A player's home when they have no club: who they are in the league
 * (my_players), then their own games this season with their line from the
 * public box scores. No video and no import allowance: it shows what the
 * league already publishes about them, and the way to get clips.
 */
export default function MyGamesPage() {
  const { lang, t, setLang } = usePlayerLang();
  const [mine, setMine] = useState<MyPlayer | null | undefined>(undefined);
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMyPlayer(createClient()).then((p) => {
      if (!cancelled) setMine(p);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const claiming = mine === null || changing;

  return (
    <Page width="narrow">
      <Toolbar
        title={mine === undefined ? "" : claiming ? t.claimTitle : t.gamesTitle}
        inline={!claiming}
        actions={
          mine && !changing ? (
            <Button variant="ghost" size="sm" onClick={() => setChanging(true)}>
              {t.notYou}
            </Button>
          ) : undefined
        }
      />
      <PageContent className="space-y-7">
        <div lang={lang} className={displayFont.variable}>
          {mine === undefined ? (
            <div className="flex justify-center py-16">
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
            </div>
          ) : claiming ? (
            <ClaimPlayer
              t={t}
              changing={mine !== null}
              onClaimed={(p) => {
                setMine(p);
                setChanging(false);
              }}
              onCancel={mine !== null ? () => setChanging(false) : undefined}
            />
          ) : (
            <MyGamesList player={mine} t={t} lang={lang} />
          )}
        </div>
        <div className="flex justify-center pb-4">
          <button
            type="button"
            onClick={() => setLang(lang === "sv" ? "en" : "sv")}
            className="rounded-md px-2 py-1 text-callout text-muted-foreground outline-none transition-colors duration-100 hover:bg-fill-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection"
          >
            {t.switchTo}
          </button>
        </div>
      </PageContent>
    </Page>
  );
}
