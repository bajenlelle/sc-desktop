"use client";

import { useEffect, useRef } from "react";
import { animate, useInView } from "framer-motion";
import { useReducedMotionSafe } from "@/lib/motion";
import type { PlayerCopy, PlayerLang } from "@/lib/player-copy";
import type { LeagueSeasonLine, PlayerAverages } from "@scoutable/shared/lib/player-games";
import { bestRank, rankLabel, type LeagueRank, type RankedStat } from "@scoutable/shared/lib/player-ranks";

function formatter(lang: PlayerLang) {
  return new Intl.NumberFormat(lang === "sv" ? "sv-SE" : "en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** A number that counts up once when it first comes into view (at rest under reduced motion). */
function CountUp({ value, format }: { value: number; format: (v: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const reduced = useReducedMotionSafe();
  useEffect(() => {
    const el = ref.current;
    if (!el || !inView || reduced) return;
    const controls = animate(0, value, {
      duration: 0.9,
      ease: [0.2, 0.8, 0.2, 1],
      onUpdate: (v) => {
        el.textContent = format(v);
      },
    });
    return () => controls.stop();
  }, [inView, reduced, value, format]);
  return <span ref={ref}>{format(value)}</span>;
}

/**
 * The season in three numbers, each with its reason (the player's place in
 * the league), then one sentence on what stands out most. No tiles: the
 * numbers are the picture.
 */
export function SeasonNumbers({
  averages,
  ranks,
  leagueName,
  season,
  doubleDoubles,
  t,
  lang,
}: {
  averages: PlayerAverages;
  ranks: Partial<Record<RankedStat, LeagueRank>>;
  leagueName: string | null;
  season: LeagueSeasonLine | null;
  doubleDoubles: number;
  t: PlayerCopy;
  lang: PlayerLang;
}) {
  const fmt = formatter(lang);
  const format = (v: number) => fmt.format(v);
  const stats: { key: "ppg" | "rpg" | "apg"; value: number | null }[] = [
    { key: "ppg", value: averages.ppg },
    { key: "rpg", value: averages.rpg },
    { key: "apg", value: averages.apg },
  ];
  const best = bestRank(ranks);
  const bestLabel = best ? rankLabel(best.rank) : null;
  // The league's own average for the stat it ranks, so the sentence and the place agree.
  const bestValue = best ? (season?.[best.stat] ?? null) : null;
  const headline =
    best && bestLabel && leagueName && bestValue !== null && bestValue !== undefined
      ? t.bestFact(best.stat, bestLabel, leagueName, format(bestValue))
      : null;
  const rest = [
    season && season.mpg !== null ? t.minutesFact(String(Math.round(season.mpg)), season.gs, season.gp) : null,
    doubleDoubles > 0 ? t.doubleDoubles(doubleDoubles) : null,
  ].filter(Boolean);

  return (
    <section className="px-0.5">
      <div className="grid grid-cols-3 gap-3">
        {stats.map(({ key, value }) => {
          const label = rankLabel(ranks[key]);
          return (
            <div key={key}>
              <p className="font-[family-name:var(--font-display)] text-[52px] leading-[0.9] font-extrabold tracking-[-0.01em] text-foreground tabular-nums [font-stretch:62%]">
                {value === null ? "–" : <CountUp value={value} format={format} />}
              </p>
              <p className="mt-1.5 text-callout leading-snug text-muted-foreground">
                {t.statShort[key]}
                {label && <span className="block font-semibold text-foreground">{t.rank(label)}</span>}
              </p>
            </div>
          );
        })}
      </div>
      {(headline || rest.length > 0) && (
        <p className="mt-5 text-body text-muted-foreground">
          {headline && <span className="font-semibold text-foreground">{headline} </span>}
          {rest.join(" ")}
        </p>
      )}
    </section>
  );
}
