"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Download, MessageCircle, Scissors, Share } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResendWelcome } from "@/components/resend-welcome";
import { useHandheld } from "@/lib/handheld";
import { pressable } from "@/lib/pressable";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { trackEvent } from "@/lib/analytics";
import { cn } from "@/lib/utils";
import { ASK_COACH_URL, type PlayerCopy, type Shooting } from "@/lib/player-copy";
import { gameRebounds, type GameLine } from "@scoutable/shared/lib/stat-lines";
import type { PlayerGame } from "@scoutable/shared/lib/player-games";

function shooting(line: GameLine): Shooting {
  const split = (made: number | null, att: number | null) => (made !== null && att !== null && att > 0 ? `${made}/${att}` : null);
  return {
    min: line.min !== null && line.min > 0 ? Math.round(line.min / 60) : null,
    fg: split(line.fgm, line.fga),
    three: split(line.tpm, line.tpa),
    ft: split(line.ftm, line.fta),
  };
}

/** The row's small line: everything but the points, which stand on their own at the right. */
function smallLine(game: PlayerGame, t: PlayerCopy): string {
  if (game.status === "dnp") return t.didNotPlay;
  if (game.status === "unknown" || !game.line) return t.unknownLine;
  const l = game.line;
  const parts: [Parameters<PlayerCopy["stat"]>[0], number | null][] = [
    ["reb", gameRebounds(l)],
    ["ast", l.ast],
    ["stl", l.stl],
    ["blk", l.blk],
  ];
  // Three at most, so the line never runs into an ellipsis on a phone.
  return parts
    .filter(([, v]) => v !== null && v > 0)
    .slice(0, 3)
    .map(([s, v]) => `${v} ${t.stat(s, v!)}`)
    .join(" · ");
}

/** Share the ask with the coach: the share sheet, else the clipboard, else the text to copy by hand. */
export function useAskCoach(t: PlayerCopy) {
  const [state, setState] = useState<{ copied: boolean; byHand: string | null }>({ copied: false, byHand: null });
  async function ask(opponent: string) {
    const text = t.shareText(opponent, ASK_COACH_URL);
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text });
        trackEvent("ask_coach_tapped", { method: "share" });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setState({ copied: true, byHand: null });
      trackEvent("ask_coach_tapped", { method: "copy" });
    } catch {
      setState({ copied: false, byHand: text });
      trackEvent("ask_coach_tapped", { method: "by_hand" });
    }
  }
  const feedback = (
    <>
      {state.copied && (
        <p role="status" className="text-callout text-muted-foreground">
          {t.copied}
        </p>
      )}
      {state.byHand && (
        <div role="status" className="space-y-1">
          <p className="text-callout text-muted-foreground">{t.copyByHand}</p>
          <p className="select-all rounded-md bg-card px-3 py-2 text-callout text-foreground ring-1 ring-separator [overflow-wrap:anywhere]">
            {state.byHand}
          </p>
        </div>
      )}
    </>
  );
  return { ask, feedback };
}

function GameDetail({ game, t, onShare }: { game: PlayerGame; t: PlayerCopy; onShare?: (game: PlayerGame) => void }) {
  const handheld = useHandheld();
  const [clipOpen, setClipOpen] = useState(false);
  const { ask, feedback } = useAskCoach(t);
  const shots = game.status === "played" && game.line ? t.shooting(shooting(game.line)) : "";
  return (
    <div className="space-y-3 pb-4 pl-[66px] pr-4">
      {shots && <p className="text-callout text-foreground tabular-nums">{shots}</p>}
      {onShare && game.status === "played" && (
        <Button variant="secondary" size="sm" onClick={() => onShare(game)}>
          <Share />
          {t.shareGame}
        </Button>
      )}
      <p className="flex items-center gap-2 text-callout text-muted-foreground">
        <span className="inline-block size-1.5 rounded-full" style={{ background: "var(--team)" }} />
        {t.noVideoTitle}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => ask(game.team.opponent.name)}>
          <MessageCircle />
          {t.askCoach}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setClipOpen((o) => !o)} aria-expanded={clipOpen}>
          <Scissors />
          {t.clipYourself}
        </Button>
      </div>
      {feedback}
      {clipOpen && (
        <div className="flex flex-col items-start gap-1 pt-1">
          {handheld ? (
            <ResendWelcome copy={{ body: `${t.clipYourselfBody} ${t.emailLinkBody}`, button: t.emailLink, results: t.emailResult }} />
          ) : (
            <>
              <p className="text-callout text-muted-foreground">{t.clipYourselfBody}</p>
              <Button asChild size="sm" className="mt-2">
                <a href={t.downloadUrl} target="_blank" rel="noreferrer" onClick={() => trackEvent("download_clicked", { placement: "web_my_games" })}>
                  <Download />
                  {t.download}
                </a>
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The season game by game: dense, aligned rows on the page itself, no cards.
 * Date, crest, opponent with the small line, result, and the points large at
 * the right edge where the eye runs down them. A row opens in place.
 */
export function GameLog({
  games,
  openId,
  onToggle,
  onShare,
  t,
  dateFormat,
}: {
  games: PlayerGame[];
  openId: string | null;
  onToggle: (game: PlayerGame) => void;
  /** Opens the game's Story card. */
  onShare?: (game: PlayerGame) => void;
  t: PlayerCopy;
  dateFormat: Intl.DateTimeFormat;
}) {
  const reduced = useReducedMotionSafe();
  const best = Math.max(0, ...games.map((g) => (g.status === "played" && g.line ? g.line.pts : 0)));
  return (
    <ul className="-mx-4 border-t border-separator">
      {games.map((g) => {
        const id = g.team.game.uuid;
        const open = openId === id;
        const won = g.team.result === "W";
        const pts = g.status === "played" && g.line ? g.line.pts : null;
        return (
          <li key={id} id={`game-${id}`} className={cn("border-b border-separator scroll-mt-24", open && "bg-fill-1")}>
            <div
              {...pressable(() => onToggle(g))}
              aria-expanded={open}
              className="grid min-h-[60px] cursor-default grid-cols-[46px_22px_minmax(0,1fr)_auto_40px] items-center gap-x-2.5 px-4 py-2.5 outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection"
            >
              <span className="whitespace-nowrap text-caption text-muted-foreground tabular-nums">
                {dateFormat.format(new Date(g.team.game.rawStartDateTime)).replace(/\./g, "")}
              </span>
              {g.team.opponent.icon ? (
                // eslint-disable-next-line @next/next/no-img-element -- league crests from the feed's CDN
                <img src={g.team.opponent.icon} alt="" className="size-[22px] rounded-full bg-white object-contain" />
              ) : (
                <span className="size-[22px] rounded-full bg-fill-2" />
              )}
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-semibold text-foreground">{g.team.opponent.name}</span>
                <span className="block truncate text-caption text-muted-foreground">{smallLine(g, t)}</span>
              </span>
              <span className="text-caption text-muted-foreground tabular-nums">
                <span className={won ? "font-bold" : undefined} style={won ? { color: "var(--team)" } : undefined}>
                  {won ? t.won : g.team.result === "L" ? t.lost : t.tied}
                </span>{" "}
                {g.team.ours}–{g.team.theirs}
              </span>
              <span className="flex flex-col items-end">
                <span
                  className="type-hero text-right text-[26px] leading-none"
                  style={pts !== null && pts === best && best > 0 ? { color: "var(--team)" } : undefined}
                >
                  {pts ?? <span className="text-muted-foreground">–</span>}
                </span>
                {/* The reward sits on the number it belongs to (Strava's medals on the map). */}
                {pts !== null && pts === best && best > 0 && (
                  <span className="mt-0.5 text-[9px] leading-none font-bold tracking-[0.06em] uppercase" style={{ color: "var(--team)" }}>
                    {t.recordShort}
                  </span>
                )}
              </span>
            </div>
            <AnimatePresence initial={false}>
              {open && (
                <motion.div
                  initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  animate={reduced ? { opacity: 1 } : { height: "auto", opacity: 1 }}
                  exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  transition={springs.standard}
                  className="overflow-hidden"
                >
                  <GameDetail game={g} t={t} onShare={onShare} />
                </motion.div>
              )}
            </AnimatePresence>
          </li>
        );
      })}
    </ul>
  );
}
