import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { describePlay, formatGameClock } from "@scoutable/shared/lib/events";
import { footageStartFromCuts, q1Baskets, tipoffFromBasket, type BasketAnchor } from "@scoutable/shared/lib/sync-anchor";
import type { AnchorCopy } from "@/components/sync-point-picker";
import { AutoHeight } from "@/components/ui/auto-height";
import { Button } from "@/components/ui/button";
import { quietControl } from "@/components/ui/filter-button";
import { trackEvent } from "@/lib/analytics";
import { fadeVariants, useReducedMotionSafe } from "@/lib/motion";
import { isLocalPath, resolveVideoInput } from "@/lib/stream";
import { isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { cn } from "@/lib/utils";
import { findCuts } from "@/lib/video-frames";
import type { PlayByPlayEvent } from "@/types/match";

/** The picker's words while the first basket is set in the tip-off's place. */
const BASKET_COPY: AnchorCopy = {
  title: "Set a basket you can see",
  instruction: "Find the frame where the ball goes in, then set it.",
  button: "Set basket here",
  confirmed: "Basket set at",
};

/** How far before a basket the picker is put, so the play leading to it is seen. */
const LEAD_S = 4;

type Surface = "import" | "game_page";

/**
 * Syncing on the first basket the coach can see, when the tip-off isn't in
 * the video (lib/sync-anchor.ts): the tip-off picker sets the basket, and
 * the tip-off is worked out from it, before the recording if need be. The
 * coach steps to a later basket when the first isn't in the footage either.
 * Setting it also looks for a jump into the game between the tip-off and the
 * basket (a recording that holds the warm-up and loses the tip-off in a
 * dropped stream): the game's footage starts there.
 *
 * `basketFirst` is a game whose protocol has no tip-off to offer (Profixio:
 * the table presses "Start period 1" minutes early, lib/profixio-import.ts):
 * its sync reference is the first made basket itself, so the picker asks for
 * a basket from the start and there is no tip-off to go back to.
 */
export function useFirstBasket({
  events,
  tipoffRealWorldTime,
  videoPath,
  surface,
  tipoffEstimate,
  seek,
  basketFirst = false,
}: {
  events: readonly PlayByPlayEvent[];
  /** The tip-off on the wall clock; null when the game has none to work from. */
  tipoffRealWorldTime: string | null;
  videoPath: string | null;
  surface: Surface;
  /** Where the tip-off is thought to be in the video (set, or suggested), to put the picker by the basket; null when nothing is. */
  tipoffEstimate: number | null;
  /** Puts the picker at a second, paused. */
  seek: (seconds: number) => void;
  /** The game syncs on its first basket, never its tip-off (Profixio). */
  basketFirst?: boolean;
}) {
  const baskets = useMemo(() => (tipoffRealWorldTime ? q1Baskets(events, tipoffRealWorldTime) : []), [events, tipoffRealWorldTime]);
  const [active, setActive] = useState(false);
  const [index, setIndex] = useState(0);
  const on = active || basketFirst;
  const basket: BasketAnchor<PlayByPlayEvent> | null = on ? (baskets[index] ?? null) : null;

  // Another video starts at the tip-off again.
  useEffect(() => {
    setActive(false);
    setIndex(0);
  }, [videoPath]);

  const estimateRef = useRef(tipoffEstimate);
  useEffect(() => {
    estimateRef.current = tipoffEstimate;
  });
  const goTo = useCallback(
    (i: number) => {
      setIndex(i);
      const b = baskets[i];
      const tip = estimateRef.current;
      if (b && tip !== null) seek(Math.max(0, tip + b.afterTipoffS - LEAD_S));
    },
    [baskets, seek],
  );

  const open = useCallback(
    (from: "link" | "strip") => {
      setActive(true);
      goTo(0);
      trackEvent("sync_first_basket_opened", { surface, from, baskets: baskets.length });
    },
    [goTo, surface, baskets.length],
  );

  /** Where the game's footage starts, from a hard cut between the tip-off and the basket; null when the footage runs unbroken. */
  const footageStartFor = useCallback(
    async (tip: number, basketSeconds: number): Promise<number | null> => {
      // A file on disk, or a cloud game's copy read through its signed URL (only the stretch up to the basket).
      if (!videoPath || (!isLocalPath(videoPath) && !isCloudVideo(videoPath))) return null;
      const from = Math.max(0, tip);
      if (basketSeconds - from < 4) return null;
      try {
        return footageStartFromCuts(await findCuts(await resolveVideoInput(videoPath), from, basketSeconds - from), tip, basketSeconds);
      } catch {
        // No cuts to read: the footage is taken to run unbroken, as it always was.
        return null;
      }
    },
    [videoPath],
  );

  /** The basket set at `seconds`: the tip-off it gives, and where the game's footage starts. */
  const set = useCallback(
    async (seconds: number): Promise<{ tip: number; footageStart: number | null } | null> => {
      if (!basket) return null;
      const tip = tipoffFromBasket(seconds, basket);
      const footageStart = await footageStartFor(tip, seconds);
      trackEvent("sync_first_basket_set", {
        surface,
        basket: index + 1,
        after_tipoff_s: Math.round(basket.afterTipoffS),
        tipoff_s: Math.round(tip * 10) / 10,
        footage_start: footageStart !== null,
      });
      return { tip, footageStart };
    },
    [basket, footageStartFor, surface, index],
  );

  return {
    /** Whether the game has a basket to sync on: the link is offered only then. */
    available: baskets.length > 0,
    active: on && basket !== null,
    /** The game syncs on a basket only: there is no tip-off to switch back to. */
    basketFirst,
    basket,
    index,
    count: baskets.length,
    open,
    close: () => {
      if (!basketFirst) setActive(false);
    },
    /** Opens on the basket the game was synced on (`sync_point.basket`), or the first when it isn't among them. */
    openAt: (eventId: number) => {
      const i = baskets.findIndex((b) => b.event.eventId === eventId);
      setActive(true);
      goTo(i >= 0 ? i : 0);
    },
    next: () => goTo(Math.min(baskets.length - 1, index + 1)),
    previous: () => goTo(Math.max(0, index - 1)),
    copy: BASKET_COPY,
    /** The basket's place in the video by a tip-off already set; null when none is. */
    confirmedFor: (tip: number | null) => (tip === null || !basket ? null : tip + basket.afterTipoffS),
    set,
  };
}

export type FirstBasket = ReturnType<typeof useFirstBasket>;

/**
 * Beside the picker's set button, where the coach decides: "Tip-off not in
 * the video?" while the tip-off is set, "Use the tip-off" while the first
 * basket is. None when the game has no basket to sync on.
 */
export function FirstBasketSwitch({ fb }: { fb: FirstBasket }) {
  if (!fb.available || fb.basketFirst) return null;
  return fb.active ? (
    <Button type="button" variant="ghost" data-sync="tipoff-link" onClick={fb.close}>
      Use the tip-off
    </Button>
  ) : (
    <Button type="button" variant="ghost" data-sync="first-basket-link" title="Set a basket you can see instead" onClick={() => fb.open("link")}>
      Tip-off not in the video?
    </Button>
  );
}

/**
 * The basket to find, under the set button that switched to it: the change
 * shows where the click was (the words above the footage change too, but out
 * of sight). It grows in there, and is scrolled into view when the row is at
 * the bottom of the window. What goes up on the scoreboard, who scores and
 * when, and steps to the next basket when this one isn't in the footage
 * either.
 */
export function FirstBasketPanel({ fb }: { fb: FirstBasket }) {
  const reduced = useReducedMotionSafe();
  const b = fb.basket;
  return (
    <AutoHeight>
      <AnimatePresence initial={false}>
        {b && (
          <motion.div
            key="basket"
            variants={fadeVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="pt-3"
            onAnimationStart={(def) => {
              if (def !== "visible") return;
              const el = document.querySelector('[data-sync="first-basket"]');
              el?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
            }}
          >
            <BasketRow fb={fb} b={b} />
          </motion.div>
        )}
      </AnimatePresence>
    </AutoHeight>
  );
}

function BasketRow({ fb, b }: { fb: FirstBasket; b: BasketAnchor<PlayByPlayEvent> }) {
  const e = b.event;
  // "9:39", not the feed's "09:39".
  const clock = e.gameClockTime ? formatGameClock(e.gameClockTime).replace(/^0(\d:)/, "$1") : null;
  return (
    <div data-sync="first-basket" className="rounded-lg bg-fill-1 px-3 pt-2 pb-2.5 text-sm">
      <p className="mb-1.5 text-footnote text-muted-foreground">
        {fb.basketFirst
          ? "This league logs no tip-off: the game is placed by a basket. Find this one in the video and set it, or step to a later one with ›."
          : "Find one of these baskets in the video and set it. Step through them with ‹ ›."}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {b.score && (
          <span data-sync="first-basket-score" className="shrink-0 rounded-md bg-background px-1.5 py-0.5 font-semibold nums shadow-xs ring-1 ring-separator">
            {b.score.home}–{b.score.away}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-foreground">{describePlay(e)}</span>
          <span className="truncate text-callout text-muted-foreground nums">
            {clock ? `Q1 ${clock} · ` : ""}
            {fb.basketFirst
              ? fb.index === 0
                ? "The first basket"
                : `${Math.round(b.afterTipoffS)} s after the first basket`
              : `${Math.round(b.afterTipoffS)} s after the tip-off`}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          <button type="button" aria-label="Earlier basket" disabled={fb.index === 0} className={cn(quietControl, "size-7 justify-center px-0 disabled:opacity-40")} onClick={fb.previous}>
            <ChevronLeft className="size-4" />
          </button>
          <span className="min-w-12 text-center text-callout text-muted-foreground nums">
            {fb.index + 1} of {fb.count}
          </span>
          <button
            type="button"
            aria-label="Later basket"
            title="Not in the video either? The next one"
            disabled={fb.index >= fb.count - 1}
            className={cn(quietControl, "size-7 justify-center px-0 disabled:opacity-40")}
            onClick={fb.next}
          >
            <ChevronRight className="size-4" />
          </button>
        </span>
      </div>
    </div>
  );
}
