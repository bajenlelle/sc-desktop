import { useState, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight, Film, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { GroupedList, GroupHeader } from "@/components/ui/group";
import { EmptyState } from "@/components/empty-state";
import { MatchRow } from "@/components/match-row";
import { LatestGameCard } from "@/components/latest-game-card";
import { useTeamCatalog } from "@/lib/my-team";
import { crestLookup } from "@scoutable/shared/lib/team-crests";
import { GamesFilterBar, type CountedValue } from "@/components/games-filter-bar";
import { RelinkVideosDialog } from "@/components/relink-videos-dialog";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { gameTabsScope, useGameTabs } from "@/lib/game-tabs";
import { listMatchesLight, setMatchArchived } from "@/lib/matches-db";
import { probeMatches, type VideoFileStatus } from "@/lib/video-probe";
import { useAuth } from "@/lib/auth-context";
import { Sentry } from "@/lib/sentry";
import { cn } from "@/lib/utils";
import type { StoredMatch } from "@/types/match";
import {
  byGameDate,
  filterIsOn,
  filterLibrary,
  gameIssues,
  groupByMonth,
  needsAttention,
  parseLibraryFilter,
  videoKind,
  EMPTY_FILTER,
  type GameIssue,
  type LibraryFilter,
} from "@scoutable/shared/lib/library-summary";
import { useSpaceTeam } from "@/lib/use-my-team-ids";
import { PROFIXIO_IMPORT, useLeagues } from "@/lib/use-leagues";
import { useLibraryCheck } from "@/lib/use-library-check";
import { READINGS_EVENT, type ReadingsDetail } from "@/lib/library-summary-keep";

function filterBySearch(list: StoredMatch[], search: string): StoredMatch[] {
  if (!search.trim()) return list;
  const q = search.toLowerCase();
  return list.filter(
    (m) =>
      m.title.toLowerCase().includes(q) ||
      m.homeTeam.name.toLowerCase().includes(q) ||
      m.awayTeam.name.toLowerCase().includes(q)
  );
}

/** "December 2026"; "No date" for games without one. */
function monthLabel(key: string): string {
  if (!key) return "No date";
  return new Date(`${key}-01T12:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

/**
 * A month's heading over its games: plain text on the page, the count muted (the web's game log, not a card).
 * A click folds the month away and back; Option-click folds or opens every month, as Finder's disclosure does.
 */
function MonthLabel({
  id,
  label,
  count,
  open,
  onToggle,
}: {
  id: string;
  label: string;
  count: number;
  open: boolean;
  onToggle: (all: boolean) => void;
}) {
  return (
    <h2 id={id} className="pb-1.5 text-callout font-semibold text-foreground">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-games`}
        onClick={(e) => onToggle(e.altKey)}
        className="group/month -mx-1 flex items-baseline gap-2 rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-selection"
      >
        {label}
        <span className="font-normal text-muted-foreground nums">{count}</span>
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 self-center text-muted-foreground/60 transition-transform duration-150 ease-out group-hover/month:text-muted-foreground motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      </button>
    </h2>
  );
}

/** "2026-27" as the importer shows a season: "2026/27". */
const seasonLabel = (id: string) => id.replace(/^(\d{4})-(\d{2})$/, "$1/$2");

/** The Games page's filters and folded months, kept per person and space on this computer. */
const filterKey = (userId: string | undefined, orgId: string | null | undefined) => `scoutable_games_filter:${userId ?? ""}:${orgId ?? ""}`;
const foldedKey = (userId: string | undefined, orgId: string | null | undefined) => `scoutable_games_folded:${userId ?? ""}:${orgId ?? ""}`;

/** The folded months as stored: month keys ("2026-11", "" for no date), anything else dropped. */
const parseFolded = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);

function useStored<T>(key: string, parse: (raw: unknown) => T): [T, (next: T) => void] {
  const read = () => {
    try {
      return parse(JSON.parse(localStorage.getItem(key) ?? "null"));
    } catch {
      return parse(null);
    }
  };
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: read() }));
  const value = state.key === key ? state.value : read();
  const set = (next: T) => {
    setState({ key, value: next });
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Without storage the choice holds for this visit.
    }
  };
  return [value, set];
}

/** The values a field of the library has, with their counts, most games first. */
function counted(matches: readonly StoredMatch[], valueOf: (m: StoredMatch) => string | null, labelOf: (v: string) => string): CountedValue[] {
  const counts = new Map<string, number>();
  for (const m of matches) {
    const v = valueOf(m);
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, label: labelOf(value), count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function MatchesPage() {
  const { user, activeOrgId, activeOrgRole, activeOrgIsPersonal, profileLoading } = useAuth();
  // The games open on this computer (the sidebar's Open games), marked Open in the list.
  const gameTabs = useGameTabs(gameTabsScope(user?.id, activeOrgId));
  const openInTabs = useMemo(() => new Set(gameTabs.tabs.map((t) => t.id)), [gameTabs.tabs]);
  const navigate = useNavigate();
  const canAccess = activeOrgIsPersonal || activeOrgRole === "coach" || activeOrgRole === "admin";
  const [matches, setMatches] = useState<StoredMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  // Not remembered across visits: archived is the exception.
  const [showArchived, setShowArchived] = useState(false);
  const [videoStatus, setVideoStatus] = useState<Map<string, VideoFileStatus>>(new Map());
  // Every local file has been looked for once: the background check waits for it, so a missing file isn't read.
  const [probed, setProbed] = useState(false);
  const teamName = useSpaceTeam()?.name ?? null;
  const leagues = useLeagues({ withProfixio: PROFIXIO_IMPORT });
  const [filter, setFilter] = useStored(filterKey(user?.id, activeOrgId), parseLibraryFilter);
  const [folded, setFolded] = useStored(foldedKey(user?.id, activeOrgId), parseFolded);

  // Machine-switch detection: matches sync via the DB, but video files live
  // on the machine that imported them. Probe each local path (1-byte local
  // fetch per game) so dead references get a badge instead of a black player.
  // Keyed on each game's video, not the array: archiving restamps `matches`
  // twice (optimistic, then stored) and must not re-probe the library.
  const probeKey = useMemo(() => matches.map((m) => `${m.id}:${m.videoUrl ?? ""}`).join("\n"), [matches]);
  useEffect(() => {
    if (matches.length === 0) return;
    let cancelled = false;
    probeMatches(matches).then((map) => {
      if (!cancelled) {
        setVideoStatus(map);
        setProbed(true);
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the games' ids and videos are fully represented by probeKey
  }, [probeKey]);

  // The Library loads archived games too and splits them here, so the toggle
  // is instant and the Archived group can show its count.
  const active = useMemo(() => matches.filter((m) => !m.archivedAt), [matches]);
  const archived = useMemo(() => matches.filter((m) => m.archivedAt), [matches]);

  // Active games only: the Relink dialog never asks about archived ones (their
  // rows still show the badge, probeMatches probes every game).
  const missingMatches = useMemo(
    () =>
      active.filter((m) => {
        const s = videoStatus.get(m.id);
        return s !== undefined && s !== "ok";
      }),
    [active, videoStatus],
  );

  useEffect(() => {
    if (profileLoading) return;
    if (activeOrgId && !canAccess) navigate("/my-playlists", { replace: true });
  }, [activeOrgId, canAccess, profileLoading, navigate]);

  // Games whose summary is missing or out of date are worked out in the background (lib/use-library-check.ts).
  useLibraryCheck(active, videoStatus, probed);
  // A game whose readings were kept while the page is open (the check above, a sync saved elsewhere): its row
  // follows, and what arrived fades in (lib/library-summary-keep.ts).
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const onReadings = (e: Event) => {
      const { matchId, librarySummary, finalScore } = (e as CustomEvent<ReadingsDetail>).detail;
      setMatches((ms) => ms.map((m) => (m.id === matchId ? { ...m, librarySummary, finalScore } : m)));
      setFresh((s) => new Set(s).add(matchId));
    };
    window.addEventListener(READINGS_EVENT, onReadings);
    return () => window.removeEventListener(READINGS_EVENT, onReadings);
  }, []);

  // What is wrong or left to do in each game, worst first.
  const issues = useMemo(() => {
    const map = new Map<string, GameIssue[]>();
    for (const m of matches) map.set(m.id, gameIssues(m, videoStatus.get(m.id)));
    return map;
  }, [matches, videoStatus]);
  const attentionOf = (m: StoredMatch) => needsAttention(issues.get(m.id) ?? []);
  const attentionCount = active.filter(attentionOf).length;

  const leagueName = (id: string) => leagues.find((l) => l.id === id)?.name ?? id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
  const leagueValues = useMemo(() => counted(active, (m) => m.leagueId ?? null, leagueName), [active, leagues]); // eslint-disable-line react-hooks/exhaustive-deps
  const seasonValues = useMemo(() => counted(active, (m) => m.seasonId ?? null, seasonLabel).sort((a, b) => (a.value < b.value ? 1 : -1)), [active]);
  const videoValues = useMemo(
    () => counted(active, (m) => videoKind(m), (v) => (v === "cloud" ? "Cloud" : "On this computer")),
    [active],
  );
  // The League column only where the list holds more than one league.
  const showLeague = leagueValues.length > 1;

  const narrow = (list: StoredMatch[]) =>
    filterBySearch(byGameDate(filterLibrary(list, filter, { teamName, attention: attentionOf })), search);
  const filteredActive = narrow(active);
  const filteredArchived = narrow(archived);
  // The newest game in the list is the page's one picture (LatestGameCard); the rest follow by month.
  const latest = search.trim() === "" ? (filteredActive[0] ?? null) : null;
  const groups = groupByMonth(latest ? filteredActive.slice(1) : filteredActive);
  // Crests from the league catalogue, by the names the games were imported with (lib/team-crests.ts).
  const { teams: catalog } = useTeamCatalog();
  const crestOf = useMemo(() => crestLookup(catalog), [catalog]);
  const filtering = filterIsOn(filter);

  useEffect(() => {
    if (!canAccess) return;
    setLoading(true);
    const load = () =>
      listMatchesLight(activeOrgId ?? undefined, { ownOnly: true, withEventCount: true })
        .then(setMatches)
        .catch(() => setMatches([]))
        .finally(() => setLoading(false));
    load();
    // The sample game is seeded fire-and-forget on first launch and may land
    // after this page already rendered.
    window.addEventListener("demo-seeded", load);
    return () => window.removeEventListener("demo-seeded", load);
  }, [activeOrgId, canAccess]);

  if (!profileLoading && !canAccess) return null;

  // Archived games stay in the list: optimistic, then the database's own stamp.
  // Undo brings the game back; bringing it back needs no toast, the row visibly moves.
  async function setArchived(match: StoredMatch, toArchived: boolean) {
    const setStamp = (archivedAt: string | undefined) =>
      setMatches((ms) => ms.map((m) => (m.id === match.id ? { ...m, archivedAt } : m)));
    setStamp(toArchived ? new Date().toISOString() : undefined);
    let stored: string | null;
    try {
      stored = await setMatchArchived(match.id, toArchived);
    } catch (err) {
      Sentry.captureException(err);
      setStamp(match.archivedAt);
      toast.error(toArchived ? "Couldn't archive the game" : "Couldn't bring the game back", {
        description: "Check the connection and try again.",
      });
      return;
    }
    setStamp(stored ?? undefined);
    if (toArchived) {
      toast("Game archived", {
        // Sonner's own description grey is unreadable on the dark themes.
        description: <span className="text-muted-foreground">Clips from it stay in your playlists.</span>,
        // The row as it is now, so a failed Undo puts it back in the Archived group.
        action: { label: "Undo", onClick: () => void setArchived({ ...match, archivedAt: stored ?? undefined }, false) },
      });
    }
  }

  const searching = search.trim() !== "" || filtering;
  // A typed search opens every month, so a game it finds is never folded away.
  const monthOpen = (key: string) => search.trim() !== "" || !folded.includes(key);
  const toggleMonth = (key: string, all: boolean) => {
    const open = monthOpen(key);
    if (all) setFolded(open ? groups.map((g) => g.key) : []);
    else setFolded(open ? [...folded, key] : folded.filter((k) => k !== key));
  };
  const archivedRowsShown = showArchived || searching;
  const renderRow = (match: StoredMatch) => (
    <MatchRow
      key={match.id}
      match={match}
      issues={issues.get(match.id) ?? []}
      teamName={teamName}
      leagueName={showLeague ? (match.leagueId ? leagueName(match.leagueId) : null) : undefined}
      crestOf={crestOf}
      openInTab={openInTabs.has(match.id)}
      fresh={fresh.has(match.id)}
      onArchive={(a) => void setArchived(match, a)}
      onDelete={() => setMatches((ms) => ms.filter((m) => m.id !== match.id))}
    />
  );

  const importButton = (
    <Button size="sm" asChild>
      <Link to="/upload">
        <Plus />
        Import game
      </Link>
    </Button>
  );

  return (
    <Page>
      <Toolbar
        title="Games"
        subtitle={
          !loading && matches.length > 0
            ? filtering
              ? `${filteredActive.length} of ${active.length} games`
              : `${active.length} games`
            : undefined
        }
        search={
          !loading && matches.length > 0 ? (
            <SearchField
              placeholder="Search games"
              aria-label="Search games"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          ) : undefined
        }
        actions={
          <>
            {missingMatches.length > 0 && (
              <RelinkVideosDialog
                missing={missingMatches}
                onRelinked={() => {
                  // Re-load + re-probe: updateVideoUrl dispatched matches-changed,
                  // but this page's loader only listens for demo-seeded.
                  listMatchesLight(activeOrgId ?? undefined, { ownOnly: true, withEventCount: true })
                    .then(setMatches)
                    .catch(() => {});
                }}
              />
            )}
            {importButton}
          </>
        }
      />
      <PageContent width="wide">
        {loading ? (
          <GroupedList>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex min-h-11 items-center gap-3 px-4 py-2">
                <div className="h-7 w-[3px] animate-pulse rounded-full bg-fill-3" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 w-1/3 animate-pulse rounded bg-fill-3" />
                  <div className="h-2.5 w-1/2 animate-pulse rounded bg-fill-2" />
                </div>
              </div>
            ))}
          </GroupedList>
        ) : matches.length === 0 ? (
          <EmptyState
            icon={<Film />}
            title="No games yet"
            body="Import a game and every play becomes a clip, synced to the official play-by-play."
            action={importButton}
          />
        ) : (
          <div className="@container/games space-y-6">
            <GamesFilterBar
              filter={filter}
              onChange={setFilter}
              teamName={teamName}
              leagues={leagueValues}
              seasons={seasonValues}
              videos={videoValues}
              attentionCount={attentionCount}
            />
            {searching && filteredActive.length === 0 && filteredArchived.length === 0 ? (
              <EmptyState
                title={filtering ? "No games match these filters" : "No games match your search"}
                body={filtering ? "Clear a filter to see more games." : "Try a different title or team name."}
                action={
                  filtering ? (
                    <Button size="sm" variant="secondary" onClick={() => setFilter(EMPTY_FILTER)}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            ) : (
            <>
            {filteredActive.length > 0 ? (
              <div className="space-y-8">
                {latest && (
                  <LatestGameCard
                    key={latest.id}
                    match={latest}
                    issues={issues.get(latest.id) ?? []}
                    teamName={teamName}
                    leagueName={latest.leagueId ? leagueName(latest.leagueId) : null}
                    crestOf={crestOf}
                    playable={(videoStatus.get(latest.id) ?? "ok") === "ok"}
                    openInTab={openInTabs.has(latest.id)}
                  />
                )}
                {groups.map((g) => {
                  const id = `month-${g.key || "none"}`;
                  const open = monthOpen(g.key);
                  return (
                    <section key={g.key || "none"} aria-labelledby={id} data-month={g.key}>
                      <MonthLabel
                        id={id}
                        label={monthLabel(g.key)}
                        count={g.games.length}
                        open={open}
                        onToggle={(all) => toggleMonth(g.key, all)}
                      />
                      {open && (
                        <div id={`${id}-games`} className="-mx-3">
                          {g.games.map(renderRow)}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>            ) : (
              !searching && (
                <EmptyState
                  title="Every game is archived"
                  body="Import a game, or show your archived games below."
                  action={importButton}
                />
              )
            )}
            {archived.length > 0 && (!searching || filteredArchived.length > 0) && (
              <section>
                <GroupHeader
                  title={
                    <>
                      Archived <span className="ml-1.5 font-normal text-muted-foreground nums">{archived.length}</span>
                    </>
                  }
                  action={
                    !searching && (
                      <Button
                        variant="ghost"
                        size="xs"
                        className="text-muted-foreground"
                        aria-expanded={showArchived}
                        onClick={() => setShowArchived((v) => !v)}
                      >
                        {showArchived ? "Hide" : "Show"}
                      </Button>
                    )
                  }
                />
                {archivedRowsShown && <div className="-mx-3">{filteredArchived.map(renderRow)}</div>}
              </section>
            )}
            </>
            )}
          </div>
        )}
      </PageContent>
    </Page>
  );
}
