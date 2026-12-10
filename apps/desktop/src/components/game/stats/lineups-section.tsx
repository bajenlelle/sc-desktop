import { matchProvider } from "@scoutable/shared/lib/provider";
import { useMemo, useState } from "react";
import { gameLineups, LINEUP_MIN_SECONDS, LINEUPS_SHOWN, type Lineup, type LineupPeriod } from "@scoutable/shared/lib/game-lineups";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { GroupHeader } from "@/components/ui/group";
import { usePlayerPhotos } from "@/components/report/use-player-photos";
import type { OpenPlays } from "./stat-cell";
import { SideTeamLink } from "./side-team-link";
import { familyNames, fullNames, LineupFaces, LineupNames, LineupWhen, minutesClock, PeriodTicks, signed, type LineupPeople } from "./lineup-parts";

/** Faces (when anyone has a photo), names; when; Min; Score; +/-. */
const gridOf = (faces: boolean) =>
  `grid ${faces ? "grid-cols-[auto_minmax(0,1fr)_minmax(7rem,13rem)_3.25rem_4rem_3rem]" : "grid-cols-[minmax(0,1fr)_minmax(7rem,13rem)_3.25rem_4rem_3rem]"} items-center gap-x-4`;

/**
 * The fives each team used, longest on the floor first: who, when they were
 * on, for how long, the score while they were and its change. Described, not
 * rated: one game is too little to rate a five, so nothing here is per 100 or
 * ranks one. The five that started and the one that closed say so. A row
 * opens every play while that five was on.
 */
export function LineupsSection({ match, hasFives, people, onOpen }: { match: StoredMatch; hasFives: boolean; people: LineupPeople; onOpen: OpenPlays }) {
  const lineups = useMemo(() => gameLineups(match.events), [match.events]);
  const ids = useMemo(() => [...lineups.home, ...lineups.away].flatMap((l) => l.personIds.map(String)), [lineups]);
  const photos = usePlayerPhotos(ids);
  return (
    <section>
      <GroupHeader title="Lineups" />
      {!hasFives ? (
        <p className="rounded-window bg-card px-4 py-3 text-subheadline text-muted-foreground ring-1 ring-separator">
          {matchProvider(match) === "profixio"
            ? "This league doesn’t record who is on the court."
            : "Lineups come with games imported since September 2026."}
        </p>
      ) : (
        <div className="space-y-4">
          <TeamLineups side={1} name={match.homeTeam.name || "Home"} lineups={lineups.home} periods={lineups.periods} people={people} photos={photos} onOpen={onOpen} />
          <TeamLineups side={2} name={match.awayTeam.name || "Away"} lineups={lineups.away} periods={lineups.periods} people={people} photos={photos} onOpen={onOpen} />
        </div>
      )}
    </section>
  );
}

function TeamLineups({
  side,
  name,
  lineups,
  periods,
  people,
  photos,
  onOpen,
}: {
  side: 1 | 2;
  name: string;
  lineups: readonly Lineup[];
  periods: readonly LineupPeriod[];
  people: LineupPeople;
  photos: ReadonlyMap<string, string>;
  onOpen: OpenPlays;
}) {
  const [all, setAll] = useState(false);
  const main = lineups.filter((l) => l.seconds >= LINEUP_MIN_SECONDS).slice(0, LINEUPS_SHOWN);
  const shown = all ? lineups : main;

  return (
    <div className="overflow-hidden rounded-window bg-card ring-1 ring-separator" data-testid={`lineups-${side}`}>
      <div className={`${gridOf(photos.size > 0)} px-4 pt-2.5 pb-2 text-subheadline text-muted-foreground`}>
        <span className={`${photos.size > 0 ? "col-span-2" : ""} truncate text-body font-semibold text-foreground`}>
          <SideTeamLink side={side} name={name} />
        </span>
        <PeriodTicks periods={periods} />
        <span className="text-right">Min</span>
        <span className="text-right">Score</span>
        <span className="text-right">+/-</span>
      </div>
      <ul className="divide-y divide-separator border-t border-separator">
        {shown.map((l) => (
          <li key={l.personIds.join()}>
            <LineupRow lineup={l} periods={periods} people={people} photos={photos} onOpen={onOpen} />
          </li>
        ))}
        {shown.length === 0 && <li className="px-4 py-2.5 text-subheadline text-muted-foreground">No five played two minutes together.</li>}
      </ul>
      {lineups.length > main.length && (
        <button
          type="button"
          onClick={() => setAll((a) => !a)}
          className="flex min-h-9 w-full items-center border-t border-separator px-4 text-left text-sm text-foreground outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection"
        >
          {all ? "Show fewer" : `Show all ${lineups.length}`}
        </button>
      )}
    </div>
  );
}

function LineupRow({
  lineup: l,
  periods,
  people,
  photos,
  onOpen,
}: {
  lineup: Lineup;
  periods: readonly LineupPeriod[];
  people: LineupPeople;
  photos: ReadonlyMap<string, string>;
  onOpen: OpenPlays;
}) {
  const names = familyNames(l.personIds, people);
  const roles = [l.started && "Started", l.closed && "Closed"].filter(Boolean).join(" · ");
  const score = l.ptsFor === null || l.ptsAgainst === null ? "–" : `${l.ptsFor}–${l.ptsAgainst}`;
  return (
    <button
      type="button"
      onClick={() => onOpen({ name: `Lineup ${names}`, eventIds: l.eventIds }, { kind: "lineup" })}
      aria-label={`Lineup ${names}, ${minutesClock(l.seconds)} minutes, ${signed(l.plusMinus)}, show plays`}
      title={`Show plays: ${fullNames(l.personIds, people)}`}
      className={`${gridOf(photos.size > 0)} w-full px-4 py-2 text-left text-sm outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection`}
    >
      {photos.size > 0 && <LineupFaces ids={l.personIds} people={people} photos={photos} />}
      <span className="min-w-0">
        <LineupNames ids={l.personIds} people={people} className="block text-foreground" />
        {roles && <span className="block text-subheadline text-muted-foreground">{roles}</span>}
      </span>
      <LineupWhen periods={periods} stints={l.stints} />
      <span className="text-right nums">{minutesClock(l.seconds)}</span>
      <span className="text-right nums text-muted-foreground">{score}</span>
      <span className="text-right font-medium nums">{signed(l.plusMinus)}</span>
    </button>
  );
}
