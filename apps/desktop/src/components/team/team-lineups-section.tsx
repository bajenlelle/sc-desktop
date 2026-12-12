import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { LIST_MIN_SECONDS, LINEUP_MIN_POSS, ONOFF_MIN_POSS, PAIR_MIN_POSS, ROTATION_MINUTES, type SeasonFive, type SeasonUnit } from "@scoutable/shared/lib/season-lineups";
import { lineupLines, namesList, playersCell } from "@scoutable/shared/lib/team-copy";
import { pickKeys, type GamePlays } from "@scoutable/shared/lib/team-video";
import { familyNames, fullNames, LineupFaces, LineupNames, minutesClock, signed, type LineupPeople } from "@/components/game/stats/lineup-parts";
import { usePlayerPhotos } from "@/components/report/use-player-photos";
import { Button } from "@/components/ui/button";
import { GroupFooter, GroupHeader } from "@/components/ui/group";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { TeamLineups } from "@/lib/use-team-lineups";
import { WatchLink } from "./watch-link";

export type LineupsTab = "fives" | "pairs" | "players";

/** Rows shown before "Show all", the most minutes first whatever their sample. */
const FIRST = 10;

type SortKey = "games" | "seconds" | "possessions" | "plusMinus" | "offRtg" | "defRtg" | "net";
const UNIT_COLS: Array<{ key: SortKey; label: string; title: string }> = [
  { key: "games", label: "GP", title: "Games it played" },
  { key: "seconds", label: "Min", title: "Minutes together" },
  { key: "possessions", label: "Poss", title: "Possessions together" },
  { key: "plusMinus", label: "+/-", title: "Points scored minus allowed together" },
  { key: "offRtg", label: "Off", title: "Points scored per 100 possessions" },
  { key: "defRtg", label: "Def", title: "Points allowed per 100 possessions" },
  { key: "net", label: "Net", title: "Scored minus allowed per 100 possessions" },
];

const one = (n: number | null) => (n === null ? "–" : n.toFixed(1));

/**
 * A team's lineups over its season (docs/teams.md, "Lineups"), from the
 * play-by-play of every game it has played: who starts and who closes, then
 * its fives, its pairs and each player on and off the floor. Season numbers:
 * ratings are per 100 possessions and only from a minimum, so a thin sample
 * is never ranked. A five in the coach's own games gets Watch, which opens
 * its plays in Plays.
 */
export function TeamLineupsSection({
  lineups,
  libraryGames,
  onWatch,
  onTab,
}: {
  lineups: TeamLineups;
  /** The coach's games of this team with their plays, for Watch; empty without any. */
  libraryGames: readonly GamePlays[];
  onWatch: (personIds: readonly number[], name: string) => void;
  onTab: (tab: LineupsTab) => void;
}) {
  const [tab, setTab] = useState<LineupsTab>("fives");
  const { season, people } = lineups;
  // Asked for once the season is in, not as each game lands: one read, not one per game.
  const photos = usePlayerPhotos(useMemo(() => (season ? [...people.keys()].map(String) : []), [season, people]));
  const nameOf = (id: number) => people.get(id)?.family || "Unknown";

  let body: React.ReactNode;
  if (lineups.status === "reading" || (lineups.status === "ready" && !season)) {
    body = (
      <div className="space-y-2" aria-busy>
        <p className="px-1 text-subheadline text-muted-foreground nums">
          Reading their games… {lineups.read} of {lineups.of}
        </p>
        <div className="h-56 animate-pulse rounded-window bg-fill-1" aria-hidden />
      </div>
    );
  } else if (lineups.failed > 0 && lineups.failed >= lineups.of) {
    body = (
      <p className="flex items-center gap-2 px-1 text-subheadline text-muted-foreground">
        Couldn't read their games.
        <Button variant="outline" size="xs" onClick={lineups.retry}>
          Try again
        </Button>
      </p>
    );
  } else if (!season || season.games === 0) {
    body = <p className="px-1 text-subheadline text-muted-foreground">No lineups yet. They come with games that list who is on the court.</p>;
  } else {
    const lines = lineupLines(season, nameOf, ROTATION_MINUTES);
    body = (
      <>
        <div className="space-y-0.5 px-1 pb-3 text-body text-foreground">
          {lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>
        {tab === "fives" && <UnitTable kind="fives" units={season.fives} min={LINEUP_MIN_POSS} people={people} photos={photos} libraryGames={libraryGames} onWatch={onWatch} />}
        {tab === "pairs" && <UnitTable kind="pairs" units={season.pairs} min={PAIR_MIN_POSS} people={people} photos={photos} libraryGames={[]} onWatch={onWatch} />}
        {tab === "players" && <OnOffTable players={season.players} people={people} photos={photos} />}
        <GroupFooter>
          From {season.games === 1 ? "their game" : `their ${season.games} games`}, every minute counted.{" "}
          {tab === "players"
            ? `Net per 100 possessions with each player on and off the floor, from ${ONOFF_MIN_POSS} possessions each.`
            : `Ratings are per 100 possessions, from ${tab === "fives" ? LINEUP_MIN_POSS : PAIR_MIN_POSS} possessions together.`}
          {lineups.failed > 0 && (
            <>
              {" "}
              Couldn't read {lineups.failed} of {lineups.of} games.{" "}
              <Button variant="outline" size="xs" onClick={lineups.retry} className="ml-1 align-baseline">
                Try again
              </Button>
            </>
          )}
        </GroupFooter>
      </>
    );
  }

  return (
    <section aria-label="Lineups">
      <GroupHeader
        title="Lineups"
        action={
          season && season.games > 0 ? (
            <SegmentedControl
              aria-label="Lineups"
              value={tab}
              onValueChange={(v) => {
                setTab(v);
                onTab(v);
              }}
              options={[
                { value: "fives", label: "Fives", title: "Five players on the floor together" },
                { value: "pairs", label: "Pairs", title: "Two players on the floor together" },
                { value: "players", label: "On/off", title: "The team with each player on and off the floor" },
              ]}
            />
          ) : undefined
        }
      />
      {body}
    </section>
  );
}

function SortHeader({ label, title, active, desc, onClick }: { label: string; title: string; active: boolean; desc: boolean; onClick: () => void }) {
  return (
    <th className="px-2 py-2 text-right font-normal whitespace-nowrap" aria-sort={active ? (desc ? "descending" : "ascending") : undefined}>
      <button
        type="button"
        title={title}
        onClick={onClick}
        className="inline-flex items-center gap-0.5 rounded px-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection"
      >
        {label}
        {active && (desc ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />)}
      </button>
    </th>
  );
}

function UnitTable({
  kind,
  units,
  min,
  people,
  photos,
  libraryGames,
  onWatch,
}: {
  kind: "fives" | "pairs";
  units: readonly (SeasonUnit | SeasonFive)[];
  min: number;
  people: LineupPeople;
  photos: ReadonlyMap<string, string>;
  libraryGames: readonly GamePlays[];
  onWatch: (personIds: readonly number[], name: string) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "seconds", desc: true });
  const [all, setAll] = useState(false);
  // Under five minutes together says nothing: those are left out, and a line says how many.
  const listed = useMemo(() => units.filter((u) => u.seconds >= LIST_MIN_SECONDS), [units]);
  const short = units.length - listed.length;
  const sorted = useMemo(() => {
    const value = (u: SeasonUnit) => u[sort.key] ?? -Infinity;
    return [...listed].sort((a, b) => (sort.desc ? value(b) - value(a) : value(a) - value(b)) || b.seconds - a.seconds);
  }, [listed, sort]);
  const shown = all ? sorted : sorted.slice(0, FIRST);
  const hidden = sorted.length - shown.length;

  // In how many of the coach's games each five was on: what Watch opens.
  const inYourGames = useMemo(() => {
    const out = new Map<string, number>();
    if (kind !== "fives" || libraryGames.length === 0) return out;
    for (const u of units) {
      const pick = { kind: "lineup" as const, personIds: u.personIds, name: "" };
      const n = libraryGames.filter((g) => pickKeys(pick, "with", [g]).length > 0).length;
      if (n > 0) out.set(u.personIds.join(), n);
    }
    return out;
  }, [kind, units, libraryGames]);
  const video = kind === "fives" && libraryGames.length > 0;

  return (
    <div className="overflow-hidden rounded-window bg-card ring-1 ring-separator">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-subheadline text-muted-foreground">
              <th className="py-2 pr-3 pl-4 text-left font-medium text-foreground">{kind === "fives" ? "Five" : "Pair"}</th>
              {UNIT_COLS.map((c) => (
                <SortHeader
                  key={c.key}
                  label={c.label}
                  title={c.title}
                  active={sort.key === c.key}
                  desc={sort.desc}
                  onClick={() => setSort((s) => (s.key === c.key ? { key: c.key, desc: !s.desc } : { key: c.key, desc: c.key !== "defRtg" }))}
                />
              ))}
              {video && <th className="py-2 pr-4 pl-3 text-right font-normal whitespace-nowrap">In your games</th>}
              <th className="w-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-separator border-t border-separator">
            {shown.map((u) => {
              const names = kind === "fives" ? familyNames(u.personIds, people) : namesList(u.personIds.map((id) => people.get(id)?.family || "Unknown"));
              const games = inYourGames.get(u.personIds.join());
              const rated = u.net !== null;
              const unrated = rated ? undefined : `Rated from ${min} possessions together`;
              return (
                <tr key={u.personIds.join()}>
                  <th scope="row" className="py-1.5 pr-3 pl-4 text-left font-normal" title={fullNames(u.personIds, people)}>
                    <span className="flex min-w-0 items-center gap-2.5">
                      {photos.size > 0 && <LineupFaces ids={u.personIds} people={people} photos={photos} px={24} />}
                      <LineupNames ids={u.personIds} people={people} join={kind === "fives" ? " · " : " and "} />
                      {"starts" in u && u.starts > 0 && <span className="shrink-0 text-subheadline text-muted-foreground nums">Started {u.starts}</span>}
                    </span>
                  </th>
                  <td className="px-2 py-1.5 text-right nums">{u.games}</td>
                  <td className="px-2 py-1.5 text-right nums">{Math.round(u.seconds / 60)}</td>
                  <td className="px-2 py-1.5 text-right nums">{Math.round(u.possessions)}</td>
                  <td className="px-2 py-1.5 text-right nums">{signed(u.plusMinus)}</td>
                  <td className="px-2 py-1.5 text-right nums text-muted-foreground" title={unrated}>{one(u.offRtg)}</td>
                  <td className="px-2 py-1.5 text-right nums text-muted-foreground" title={unrated}>{one(u.defRtg)}</td>
                  <td className="px-2 py-1.5 text-right font-medium nums" title={unrated}>
                    {rated ? signed(u.net, 1) : <span className="font-normal text-muted-foreground">–</span>}
                  </td>
                  {video && (
                    <td className="py-1.5 pr-4 pl-3 text-right whitespace-nowrap">
                      {games ? (
                        <span className="inline-flex items-baseline gap-2 text-subheadline nums">
                          <span className="text-muted-foreground">{playersCell(games)}</span>
                          <WatchLink onClick={() => onWatch(u.personIds, namesList(u.personIds.map((id) => people.get(id)?.family || "Unknown")))} label={`Watch ${names}`} />
                        </span>
                      ) : (
                        <span className="text-subheadline text-muted-foreground">Not in your games</span>
                      )}
                    </td>
                  )}
                  <td />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(hidden > 0 || all) && (
        <button
          type="button"
          onClick={() => setAll((a) => !a)}
          className="flex min-h-9 w-full items-center border-t border-separator px-4 text-left text-sm text-foreground outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection"
        >
          {all ? "Show fewer" : `Show all ${sorted.length}`}
        </button>
      )}
      {short > 0 && (
        <p className="border-t border-separator px-4 py-2 text-subheadline text-muted-foreground">
          {sorted.length === 0 ? `No ${kind === "fives" ? "five" : "pair"} played ${LIST_MIN_SECONDS / 60} minutes together yet. ` : ""}
          {short} {short === 1 ? (kind === "fives" ? "five" : "pair") : kind} under {LIST_MIN_SECONDS / 60} minutes together {short === 1 ? "isn't" : "aren't"} listed.
        </p>
      )}
    </div>
  );
}

type OnOffKey = "games" | "perGame" | "on" | "off" | "diff";
const ONOFF_COLS: Array<{ key: OnOffKey; label: string; title: string }> = [
  { key: "games", label: "GP", title: "Games played" },
  { key: "perGame", label: "Min", title: "Minutes a game" },
  { key: "on", label: "On", title: "The team's net per 100 possessions with the player on the floor" },
  { key: "off", label: "Off", title: "The team's net per 100 possessions with the player off the floor" },
  { key: "diff", label: "On − off", title: "How much better the team does with the player on" },
];

function OnOffTable({ players, people, photos }: { players: NonNullable<TeamLineups["season"]>["players"]; people: LineupPeople; photos: ReadonlyMap<string, string> }) {
  const [sort, setSort] = useState<{ key: OnOffKey; desc: boolean }>({ key: "perGame", desc: true });
  const rows = useMemo(() => {
    const value = (p: (typeof players)[number]): number => {
      switch (sort.key) {
        case "games":
          return p.games;
        case "perGame":
          return p.games > 0 ? p.seconds / p.games : 0;
        case "on":
          return p.on.net ?? -Infinity;
        case "off":
          return p.off.net ?? -Infinity;
        case "diff":
          return p.diff ?? -Infinity;
      }
    };
    return players.filter((p) => p.seconds > 0).sort((a, b) => (sort.desc ? value(b) - value(a) : value(a) - value(b)));
  }, [players, sort]);

  return (
    <div className="overflow-hidden rounded-window bg-card ring-1 ring-separator">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-subheadline text-muted-foreground">
              <th className="py-2 pr-3 pl-4 text-left font-medium text-foreground">Player</th>
              {ONOFF_COLS.map((c) => (
                <SortHeader
                  key={c.key}
                  label={c.label}
                  title={c.title}
                  active={sort.key === c.key}
                  desc={sort.desc}
                  onClick={() => setSort((s) => (s.key === c.key ? { key: c.key, desc: !s.desc } : { key: c.key, desc: true }))}
                />
              ))}
              <th className="w-4" />
            </tr>
          </thead>
          <tbody className="divide-y divide-separator border-t border-separator">
            {rows.map((p) => {
              const person = people.get(p.personId);
              return (
                <tr key={p.personId}>
                  <th scope="row" className="py-1.5 pr-3 pl-4 text-left font-normal">
                    <span className="flex min-w-0 items-center gap-2">
                      {photos.size > 0 && <LineupFaces ids={[p.personId]} people={people} photos={photos} px={24} />}
                      <span className="w-6 shrink-0 text-right text-muted-foreground nums">{person?.number ?? ""}</span>
                      <span className="truncate">{person?.name || "Unknown"}</span>
                    </span>
                  </th>
                  <td className="px-2 py-1.5 text-right nums">{p.games}</td>
                  <td className="px-2 py-1.5 text-right nums">{p.games > 0 ? minutesClock(p.seconds / p.games) : "–"}</td>
                  <td className="px-2 py-1.5 text-right nums">{signed(p.on.net, 1)}</td>
                  <td className="px-2 py-1.5 text-right nums">{signed(p.off.net, 1)}</td>
                  <td className="px-2 py-1.5 text-right font-medium nums">{signed(p.diff, 1)}</td>
                  <td />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
