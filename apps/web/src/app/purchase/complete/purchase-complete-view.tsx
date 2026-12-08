"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";
import { useCopy } from "@/lib/i18n";
import { PUBLIC_COPY, type PublicCopy } from "@/lib/i18n/messages/public";
import { seasonLabel } from "@scoutable/shared/lib/player-access";

export type CompleteState =
  | { kind: "ready"; purchase: "single_game" | "season_pass"; teamName: string | null; seasonId: string | null }
  | { kind: "processing" }
  | { kind: "canceled" }
  | { kind: "unknown" };

function copy(state: CompleteState, t: PublicCopy["purchase"]): { title: string; body: string } {
  switch (state.kind) {
    case "ready":
      if (state.purchase === "season_pass") {
        return {
          title: t.seasonReady(state.seasonId ? seasonLabel(state.seasonId) : ""),
          body: t.seasonBody(state.teamName),
        };
      }
      return { title: t.gameReady, body: t.gameBody };
    case "processing":
      return t.processing;
    case "canceled":
      return t.canceled;
    default:
      return t.unknown;
  }
}

/**
 * What Stripe's return page says: the purchase is ready, on its way, canceled
 * or unconfirmed. The desktop app picks the purchase up on its own, so the
 * page mostly says what happened; a payment it couldn't confirm leads to us.
 */
export default function PurchaseCompleteView({ state }: { state: CompleteState }) {
  const copyAll = useCopy(PUBLIC_COPY);
  const t = copyAll.purchase;
  const { title, body } = copy(state, t);
  return (
    <StatusScreen
      className="min-h-dvh"
      title={title}
      body={body}
      actions={
        state.kind === "unknown" ? (
          <Button asChild size="xl">
            <a href="mailto:hello@scoutable.se">{copyAll.emailUs}</a>
          </Button>
        ) : (
          <Button asChild size="xl" variant="ghost" className="text-muted-foreground hover:text-foreground">
            <Link href="/">{copyAll.goHome}</Link>
          </Button>
        )
      }
    />
  );
}
