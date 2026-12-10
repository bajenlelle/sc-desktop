import type { LineupPeriod, LineupStint } from "@scoutable/shared/lib/game-lineups";
import { PlayerPhoto } from "@/components/report/player-photo";
import { cn } from "@/lib/utils";

/** What a lineup row says about a player: shirt number and names. */
export interface LineupPerson {
  number: string;
  name: string;
  /** The family name, for the row's names; the full name when unknown. */
  family: string;
}
export type LineupPeople = ReadonlyMap<number, LineupPerson>;

export const familyNames = (ids: readonly number[], people: LineupPeople) => ids.map((id) => people.get(id)?.family || "Unknown").join(" · ");
export const fullNames = (ids: readonly number[], people: LineupPeople) =>
  ids.map((id) => {
    const p = people.get(id);
    return p ? `${p.number ? `#${p.number} ` : ""}${p.name}` : "Unknown";
  }).join(", ");

/** "12:34" from seconds. */
export const minutesClock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
/** "+4", "−3", "0"; an en dash for no value. */
export const signed = (n: number | null, digits = 0) => {
  if (n === null) return "–";
  const r = Number(n.toFixed(digits));
  return r > 0 ? `+${r.toFixed(digits)}` : r < 0 ? `−${(-r).toFixed(digits)}` : (0).toFixed(digits);
};

/**
 * The players of a lineup as overlapping faces, in the given order. A player
 * without a photo is their shirt number on a quiet disc.
 */
export function LineupFaces({ ids, people, photos, px = 26 }: { ids: readonly number[]; people: LineupPeople; photos: ReadonlyMap<string, string>; px?: number }) {
  return (
    <span className="flex shrink-0 items-center" aria-hidden>
      {ids.map((id, i) => (
        <span key={id} className={cn("rounded-full bg-card ring-2 ring-card", i > 0 && "-ml-2")} style={{ zIndex: ids.length - i }}>
          <PlayerPhoto
            photoKey={photos.get(String(id))}
            px={px}
            fallback={
              <span
                style={{ width: px, height: px }}
                className="grid shrink-0 place-items-center rounded-full bg-fill-2 text-caption font-semibold text-muted-foreground nums"
              >
                {people.get(id)?.number || "?"}
              </span>
            }
          />
        </span>
      ))}
    </span>
  );
}

/**
 * When a five was on the floor: the game's periods side by side, as long as
 * they are, with its stretches in ink. A quiet track between them.
 */
export function LineupWhen({ periods, stints, className }: { periods: readonly LineupPeriod[]; stints: readonly LineupStint[]; className?: string }) {
  const total = periods.reduce((s, p) => s + p.length, 0);
  if (total <= 0) return null;
  return (
    <span className={cn("flex h-2 w-full gap-px", className)} aria-hidden>
      {periods.map((p) => (
        <span key={p.period} className="relative h-full overflow-hidden rounded-[2px] bg-fill-1" style={{ flexGrow: p.length, flexBasis: 0 }}>
          {stints
            .filter((s) => s.end > p.start && s.start < p.start + p.length)
            .map((s) => {
              const from = Math.max(s.start, p.start) - p.start;
              const to = Math.min(s.end, p.start + p.length) - p.start;
              return (
                <span
                  key={s.start}
                  className="absolute inset-y-0 bg-foreground/75"
                  style={{ left: `${(from / p.length) * 100}%`, width: `${((to - from) / p.length) * 100}%` }}
                />
              );
            })}
        </span>
      ))}
    </span>
  );
}

/** The quarters under a when strip's column heading: Q1 … Q4, OT. */
export function PeriodTicks({ periods }: { periods: readonly LineupPeriod[] }) {
  return (
    <span className="flex w-full gap-px" aria-hidden>
      {periods.map((p) => (
        <span key={p.period} className="text-left" style={{ flexGrow: p.length, flexBasis: 0 }}>
          {p.period <= 4 ? `Q${p.period}` : p.period === 5 ? "OT" : `OT${p.period - 4}`}
        </span>
      ))}
    </span>
  );
}

/**
 * A lineup's players as shirt number and family name, the number in
 * secondary text: "4 Lind · 12 Berg · …". `join` is what sits between two.
 */
export function LineupNames({ ids, people, join = " · ", className }: { ids: readonly number[]; people: LineupPeople; join?: string; className?: string }) {
  return (
    <span className={cn("min-w-0 truncate", className)}>
      {ids.map((id, i) => {
        const p = people.get(id);
        return (
          <span key={id}>
            {i > 0 && join}
            {p?.number && <span className="text-muted-foreground nums">{p.number}&nbsp;</span>}
            {p?.family || "Unknown"}
          </span>
        );
      })}
    </span>
  );
}
