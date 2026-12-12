import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, Shield } from "lucide-react";
import { leagueTables, nextGame } from "@scoutable/shared/lib/team-schedule";
import { choiceKey, leagueChoices, pickTeamsLeague, type LeagueChoice } from "@scoutable/shared/lib/teams-league";
import { EmptyState } from "@/components/empty-state";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { gameDay } from "@/components/team/dates";
import { LeagueTable, LeagueTableSkeleton } from "@/components/team/league-table";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import { prefetchLeague } from "@/lib/league-data";
import { useLeague } from "@/lib/use-league";
import { useLeagues } from "@/lib/use-leagues";
import { useLibraryGames } from "@/lib/use-library-games";
import { useMyTeam } from "@/lib/my-team";
import { useMyTeamIds, useSpaceTeam } from "@/lib/use-my-team-ids";
import { useTeamReport } from "@/lib/use-team-report";
import { TeamReportButton } from "@/components/report/team-report-button";

const rememberKey = (orgId: string) => `scoutable_teams_league:${orgId}`;
const shownKey = (orgId: string) => `scoutable_teams_league_shown:${orgId}`;

function readKey(key: (orgId: string) => string, orgId: string | null): string | null {
  if (!orgId) return null;
  try {
    return localStorage.getItem(key(orgId));
  } catch {
    return null;
  }
}

const readRemembered = (orgId: string | null) => readKey(rememberKey, orgId);

function remember(orgId: string | null, choice: LeagueChoice): void {
  if (!orgId) return;
  try {
    localStorage.setItem(rememberKey(orgId), choiceKey(choice));
  } catch {
    // A convenience only: the page still opens on a sensible league without it.
  }
}

/**
 * The league's teams (docs/teams.md): one table per group, in standings order,
 * with each team's points per possession at both ends and how many of its
 * games the coach has. A row opens the team's page.
 */
export function TeamsPage() {
  const { activeOrgId } = useAuth();
  const leagues = useLeagues();
  const choices = useMemo(() => leagueChoices(leagues), [leagues]);
  const library = useLibraryGames();
  const spaceTeam = useSpaceTeam();
  const { loaded: myTeamLoaded } = useMyTeam();
  const [chosen, setChosen] = useState<string | null>(() => readRemembered(activeOrgId));
  useEffect(() => setChosen(readRemembered(activeOrgId)), [activeOrgId]);
  // Until the library and Your team are read, the league shown last in this space stands in for their pick, so
  // the page doesn't draw (and read) a league it's about to leave. It decides nothing once they're in.
  const hintsIn = library.ready && myTeamLoaded;

  const choice = useMemo(
    () =>
      pickTeamsLeague(choices, {
        remembered: chosen ?? (hintsIn ? null : readKey(shownKey, activeOrgId)),
        myTeam: spaceTeam ? { leagueId: spaceTeam.leagueId, seasonId: spaceTeam.seasonId } : null,
        newestGameLeagueId: library.newestLeagueId,
      }),
    [choices, chosen, hintsIn, activeOrgId, spaceTeam, library.newestLeagueId],
  );
  useEffect(() => {
    if (!choice || !hintsIn || !activeOrgId) return;
    try {
      localStorage.setItem(shownKey(activeOrgId), choiceKey(choice));
    } catch {
      // A convenience only.
    }
  }, [choice, hintsIn, activeOrgId]);
  const competitionId = choice?.competitionId ?? null;
  const { status, payload, fixtures, league, retry } = useLeague(competitionId);
  const mine = useMyTeamIds(competitionId, leagues);
  const libraryIds = useMemo(() => new Set(library.games.keys()), [library.games]);

  const tables = useMemo(() => (league ? leagueTables(league, fixtures, libraryIds, mine) : []), [league, fixtures, libraryIds, mine]);
  const next = useMemo(() => (payload ? nextGame(fixtures, payload, mine, new Date()) : null), [payload, fixtures, mine]);
  // The next game's report: the row is from the space's team's side, the report from the opponent's.
  const nextTeam = useMemo(() => (next && competitionId ? { competitionId, teamId: next.opponentId } : null), [next, competitionId]);
  const nextReportGame = useMemo(() => (next?.at ? { id: String(next.matchId), at: next.at, home: !next.home } : null), [next]);
  const nextReport = useTeamReport(nextTeam, nextReportGame, "next_game");

  const pick = (key: string) => {
    const c = choices.find((x) => choiceKey(x) === key);
    if (!c) return;
    remember(activeOrgId, c);
    setChosen(key);
    trackEvent("teams_league_changed", { league: c.leagueId, season: c.seasonId });
  };

  return (
    <Page>
      <Toolbar
        title="Teams"
        principal={
          choice ? (
            // Opening the menu starts reading every league in it, so the one picked is usually in by the click
            // (free for a league read in the last half hour, league-data.ts).
            <DropdownMenu onOpenChange={(open) => open && choices.forEach((c) => prefetchLeague(c.competitionId))}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  {choice.label}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center">
                <DropdownMenuRadioGroup value={choiceKey(choice)} onValueChange={pick}>
                  {choices.map((c) => (
                    <DropdownMenuRadioItem key={choiceKey(c)} value={choiceKey(c)}>
                      {c.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />
      <PageContent width="wide">
        {!choice ? (
          <EmptyState icon={<Shield />} title="No leagues yet" body="Teams appear here for the leagues you can import games from." />
        ) : status === "failed" ? (
          <EmptyState
            title="Couldn't load the league."
            body="Check your connection and try again."
            action={
              <Button size="sm" variant="outline" onClick={retry}>
                Try again
              </Button>
            }
          />
        ) : status === "unavailable" ? (
          <EmptyState icon={<Shield />} title="This league has no team statistics." body="Choose another league above." />
        ) : status !== "ready" ? (
          <LeagueTableSkeleton />
        ) : (
          <div className="space-y-6">
            {next && (
              <div className="flex items-center rounded-window bg-card ring-1 ring-separator">
                <Link
                  to={`/teams/${competitionId}/${next.opponentId}`}
                  state={{ from: "teams" }}
                  className="group flex min-w-0 flex-1 items-center gap-3 rounded-window px-4 py-3 outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-selection"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-subheadline text-muted-foreground">Your next game</span>
                    <span className="block truncate font-medium text-foreground">
                      {next.opponentName}, {next.home ? "home" : "away"} · {gameDay(next.at)}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground/50 group-hover:text-muted-foreground" />
                </Link>
                {/* Beside the link, not in it: a button can't sit inside a link. */}
                <TeamReportButton control={nextReport} className="mx-2 shrink-0" />
              </div>
            )}
            {tables.map((t) => (
              <LeagueTable key={String(t.group)} table={t} competitionId={competitionId!} />
            ))}
          </div>
        )}
      </PageContent>
    </Page>
  );
}
