import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { FileText, MoreHorizontal } from "lucide-react";
import { Crest } from "@/components/crest";
import { DisclosureHeading } from "@/components/disclosure-heading";
import { NextGameCard, ReachBar } from "@/components/report/next-game-card";
import { ReportFaces } from "@/components/report/report-faces";
import { usePlayerPhotos } from "@/components/report/use-player-photos";
import { useTeamCatalog } from "@/lib/my-team";
import { useNextOpponent } from "@/lib/use-next-opponent";
import { useReportGames } from "@/lib/use-report-games";
import { useSpaceTeam } from "@/lib/use-my-team-ids";
import { useStored } from "@/lib/use-stored";
import { useReportStarter } from "@/lib/use-team-report";
import { crestLookup } from "@scoutable/shared/lib/team-crests";
import { reportGameDay } from "@scoutable/shared/lib/team-report";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { GroupedList } from "@/components/ui/group";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/empty-state";
import { NewReportPopover } from "@/components/report/new-report-popover";
import { reportPath, type ReportPageState } from "@/pages/report";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { useAuth } from "@/lib/auth-context";
import { trackEvent } from "@/lib/analytics";
import { reportBaseUrl } from "@/lib/scouting-report";
import { revokeScoutingReport } from "@/lib/scouting-reports-db";
import { deleteReport, renameReport } from "@/lib/team-report";
import { DeleteReportDialog } from "@/components/report/delete-report-dialog";
import { useReportList } from "@/lib/use-report-list";
import { cn } from "@/lib/utils";
import { APP_OPEN_HASH, openedLabel, scoutingReportUrl } from "@scoutable/shared/lib/scouting-reports-db";
import { REPORT_TITLE_MAX } from "@scoutable/shared/lib/report-draft";
import { listMyReportReach } from "@/lib/scouting-report-inbox-db";
import {
  filterReportList,
  gamePlayed,
  groupReportList,
  type ReportGameFacts,
  type ReportListFilter,
  type ReportListGroupKey,
  type ReportListItem,
} from "@scoutable/shared/lib/scouting-report-list";

const GROUP_LABEL: Record<ReportListGroupKey, string> = { coming: "Coming up", played: "Played", none: "No game" };

/** The groups folded away, kept per person and space on this computer. */
const foldedKey = (userId: string | undefined, orgId: string | null | undefined) => `scoutable_reports_folded:${userId ?? ""}:${orgId ?? ""}`;
const parseFolded = (raw: unknown): ReportListGroupKey[] =>
  Array.isArray(raw) ? raw.filter((k): k is ReportListGroupKey => k === "coming" || k === "played" || k === "none") : [];

/** The name a row shows: the team for a report named after it ("AIK · Sat 28 Nov" → "AIK", the day has its column), else its title. */
function rowName(item: ReportListItem): string {
  const team = item.team?.name;
  if (team && (item.title === team || item.title.startsWith(`${team} · `))) return team;
  return item.title;
}

type RowAction = "open" | "rename" | "duplicate" | "copy" | "browser" | "stop" | "share_again" | "show_clips" | "delete";

/**
 * A row's menu, the same in the ⋯ button and on right-click: what can be done depends on where the report
 * stands. A report that owns its clips has no playlist to show (its clips are in the report); one made on a
 * playlist the coach keeps shows it.
 */
function rowActions(item: ReportListItem): (RowAction | "-")[] {
  const clips: (RowAction | "-")[] = item.ownClips ? [] : ["-", "show_clips"];
  switch (item.status) {
    case "live":
      return ["open", "rename", "duplicate", "copy", "browser", ...clips, "-", "stop", "delete"];
    case "expired":
    case "stopped":
      return ["open", "rename", "duplicate", "share_again", ...clips, "-", "delete"];
    case "draft":
      return ["open", "rename", "duplicate", ...clips, "-", "delete"];
  }
}

const ACTION_LABEL: Record<RowAction, string> = {
  open: "Open report",
  rename: "Rename…",
  duplicate: "Duplicate",
  copy: "Copy link",
  browser: "Open in browser",
  stop: "Stop sharing…",
  share_again: "Share again…",
  show_clips: "Show clips",
  delete: "Delete report…",
};

/**
 * Every scouting report the coach has in this space, shared or still a draft
 * (lib/scouting-report-list.ts), by the game it prepares for: the next game
 * as the page's one card (its report, or Start report), then Coming up,
 * Played (with the result) and No game. A row shows the opponent's crest, the
 * day, the players by face and number and how it was read; it opens the
 * report, and its menu copies or opens the link, stops it, or shares an ended
 * one again.
 */
export function ReportsPage() {
  const { user, activeOrgId, activeOrgRole, activeOrgIsPersonal, profileLoading } = useAuth();
  const navigate = useNavigate();
  const canAccess = activeOrgIsPersonal || activeOrgRole === "coach" || activeOrgRole === "admin";
  const { state, reload } = useReportList();
  const [filter, setFilter] = useState<ReportListFilter>("all");
  const [search, setSearch] = useState("");
  const [stopTarget, setStopTarget] = useState<ReportListItem | null>(null);
  const [stopping, setStopping] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ReportListItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  // The row whose name is being typed, and names saved here before the list is read again.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    if (profileLoading) return;
    if (activeOrgId && !canAccess) navigate("/my-playlists", { replace: true });
  }, [activeOrgId, canAccess, profileLoading, navigate]);

  const items = state.kind === "ready" ? state.items : [];
  // Reports sent to players' phones say how many of those they reach opened them.
  const [reach, setReach] = useState<Map<string, { reached: number; opened: number }>>(new Map());
  useEffect(() => {
    if (state.kind !== "ready") return;
    let current = true;
    listMyReportReach()
      .then((m) => current && setReach(m))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [state]);
  const counts = useMemo(
    () => ({
      all: items.length,
      shared: items.filter((i) => i.status !== "draft").length,
      drafts: items.filter((i) => i.status === "draft").length,
    }),
    [items],
  );
  const visible = useMemo(() => filterReportList(items, filter, search), [items, filter, search]);
  // The day the page reads the games against; a new day on the next list read.
  const now = useMemo(() => new Date(), [state]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => groupReportList(visible, now), [visible, now]);
  const games = useReportGames(items);
  const photos = usePlayerPhotos(useMemo(() => items.flatMap((i) => i.faces.map((f) => f.id)), [items]));
  const { teams: catalog } = useTeamCatalog();
  const crestOf = useMemo(() => crestLookup(catalog), [catalog]);
  const spaceTeam = useSpaceTeam();
  const starter = useReportStarter();
  const next = useNextOpponent(state.kind === "ready");
  const [folded, setFolded] = useStored(foldedKey(user?.id, activeOrgId), parseFolded);
  const searching = search.trim() !== "";
  const groupOpen = (key: ReportListGroupKey) => searching || !folded.includes(key);
  const toggleGroup = (key: ReportListGroupKey, all: boolean) => {
    const open = groupOpen(key);
    if (all) setFolded(open ? groups.map((g) => g.key) : []);
    else setFolded(open ? [...folded, key] : folded.filter((k) => k !== key));
  };

  // The page's one card: the space's next game and its report (or none yet); without a known next game, the
  // soonest report with its game ahead. Only on the whole list.
  const hero = useMemo(() => {
    if (filter !== "all" || searching || state.kind !== "ready") return null;
    if (next) {
      const item = items.find((i) => i.game?.id === next.game.id && (!i.team || i.team.teamId === next.teamId));
      // Without a report for it yet, the coach's latest one on this team can be where the new one starts.
      const last = item
        ? undefined
        : items
            .filter((i) => i.team?.competitionId === next.competitionId && i.team.teamId === next.teamId && i.game?.id !== next.game.id)
            .sort((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt))[0];
      return { eyebrow: "Next game", teamName: next.name, game: next.game, item, last, competitionId: next.competitionId, teamId: next.teamId };
    }
    if (next === undefined) return null;
    const soonest = items.filter((i) => i.game && !gamePlayed(i.game, now)).sort((a, b) => Date.parse(a.game!.at) - Date.parse(b.game!.at))[0];
    if (!soonest?.game) return null;
    return { eyebrow: "Coming up", teamName: soonest.team?.name ?? rowName(soonest), game: soonest.game, item: soonest, last: undefined, competitionId: soonest.team?.competitionId, teamId: soonest.team?.teamId };
  }, [filter, searching, state.kind, next, items, now]);

  if (!profileLoading && !canAccess) return null;

  function act(item: ReportListItem, action: RowAction) {
    if (action !== "stop" && action !== "delete") trackEvent("scouting_report_list_action", { action, status: item.status });
    const url = item.reportId ? scoutingReportUrl(reportBaseUrl(), item.reportId) : null;
    switch (action) {
      case "open":
        navigate(reportPath(item.playlistId), { state: {} satisfies ReportPageState });
        break;
      case "share_again":
        navigate(reportPath(item.playlistId), { state: { share: true } satisfies ReportPageState });
        break;
      case "show_clips":
        navigate("/playlists", { state: { restore: { playlistId: item.playlistId } } });
        break;
      case "copy":
        if (url) void navigator.clipboard.writeText(url).then(() => toast("Link copied"));
        break;
      case "browser":
        if (url) void openUrl(`${url}${APP_OPEN_HASH}`);
        break;
      case "stop":
        setStopTarget(item);
        break;
      case "delete":
        setDeleteTarget(item);
        break;
      case "rename":
        setRenaming(item.playlistId);
        break;
      case "duplicate":
        void starter.duplicate(item.playlistId, "list");
        break;
    }
  }

  // A report has one name (lib/team-report.ts, renameReport): the row shows it at once, and goes back if the write fails.
  function rename(item: ReportListItem, typed: string) {
    setRenaming(null);
    const name = typed.trim();
    if (!name || name === (names.get(item.playlistId) ?? item.title)) return;
    setNames((m) => new Map(m).set(item.playlistId, name));
    renameReport({ id: item.playlistId, kind: item.ownClips ? "report" : undefined }, name)
      .then(reload)
      .catch((e) => {
        console.error("[reports] couldn't rename the report:", e);
        setNames((m) => {
          const next = new Map(m);
          next.delete(item.playlistId);
          return next;
        });
        toast.error("Couldn’t rename the report. Check your connection and try again.");
      });
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteReport({
        playlistId: deleteTarget.playlistId,
        ownClips: deleteTarget.ownClips,
        liveReportId: deleteTarget.status === "live" ? deleteTarget.reportId : null,
      });
      trackEvent("scouting_report_list_action", { action: "delete", status: deleteTarget.status });
      toast("Report deleted");
      setDeleteTarget(null);
      reload();
    } catch {
      toast.error("Couldn’t delete the report. Try again.");
    } finally {
      setDeleting(false);
    }
  }

  async function confirmStop() {
    if (!stopTarget?.reportId) return;
    setStopping(true);
    try {
      await revokeScoutingReport(stopTarget.reportId);
      trackEvent("scouting_report_list_action", { action: "stop", status: stopTarget.status });
      trackEvent("scouting_report_revoked", { via: "list" });
      toast("Report is no longer shared");
      setStopTarget(null);
      reload();
    } catch {
      toast.error("Couldn’t stop sharing. Try again.");
    } finally {
      setStopping(false);
    }
  }


  return (
    <Page>
      <Toolbar
        title="Reports"
        subtitle={counts.all > 0 ? `${counts.all} ${counts.all === 1 ? "report" : "reports"}` : undefined}
        actions={counts.all > 0 || hero ? <NewReportPopover /> : undefined}
        search={
          counts.all > 0 ? (
            <SearchField
              placeholder="Search reports"
              aria-label="Search reports"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          ) : undefined
        }
      />
      <PageContent width="wide">
        {/* With no reports yet, the page waits for the next game too, so it never swaps its empty state for the card under the pointer. */}
        {state.kind === "loading" || (state.kind === "ready" && counts.all === 0 && next === undefined) ? (
          <GroupedList>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex min-h-14 items-center gap-3 px-4 py-2">
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 w-1/3 animate-pulse rounded bg-fill-3" />
                  <div className="h-2.5 w-1/2 animate-pulse rounded bg-fill-2" />
                </div>
              </div>
            ))}
          </GroupedList>
        ) : state.kind === "error" ? (
          <EmptyState
            title="Couldn’t load your reports"
            body="Check your connection and try again."
            action={
              <Button size="sm" variant="outline" onClick={reload}>
                Try again
              </Button>
            }
          />
        ) : counts.all === 0 && !hero ? (
          <EmptyState
            icon={<FileText />}
            title="No reports yet"
            body={
              activeOrgIsPersonal
                ? "Start one for your next opponent, with their players and what stands out filled in, or a blank one."
                : "Your reports from this club’s playlists show up here. Start one for your next opponent, with their players and what stands out filled in, or a blank one."
            }
            action={<NewReportPopover variant="default" />}
          />
        ) : (
          <div className="@container/reports space-y-8">
            {counts.all > 0 && (
              <SegmentedControl
                aria-label="Show"
                value={filter}
                onValueChange={setFilter}
                options={[
                  { value: "all", label: <>All <span className="opacity-60 nums">{counts.all}</span></> },
                  { value: "shared", label: <>Shared <span className="opacity-60 nums">{counts.shared}</span></> },
                  { value: "drafts", label: <>Drafts <span className="opacity-60 nums">{counts.drafts}</span></> },
                ]}
              />
            )}
            {hero && (
              <NextGameCard
                key={`${hero.game.id}:${hero.item?.playlistId ?? "none"}`}
                eyebrow={hero.eyebrow}
                teamName={hero.teamName}
                game={hero.game}
                ownCrest={spaceTeam?.logoUrl ?? null}
                theirCrest={(hero.item && games.get(hero.item.playlistId)?.crest) || crestOf(hero.teamName)}
                item={hero.item}
                last={hero.last}
                onStartFromLast={() => hero.last && void starter.duplicate(hero.last.playlistId, "next_game")}
                reach={hero.item?.reportId ? reach.get(hero.item.reportId) : undefined}
                photos={photos}
                now={now}
                busy={starter.busy}
                onOpen={() => hero.item && act(hero.item, "open")}
                onShareAgain={() => hero.item && act(hero.item, "share_again")}
                onStart={() => {
                  if (hero.competitionId && hero.teamId) void starter.forTeam({ competitionId: hero.competitionId, teamId: hero.teamId }, hero.game);
                }}
              />
            )}
            {counts.all > 0 && visible.length === 0 ? (
              <EmptyState
                title="No reports match"
                body={searching ? "Try a different title or playlist name." : "Nothing here with this filter."}
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setFilter("all");
                      setSearch("");
                    }}
                  >
                    Show all reports
                  </Button>
                }
              />
            ) : (
              groups.map((g) => {
                const id = `reports-${g.key}`;
                const open = groupOpen(g.key);
                return (
                  <section key={g.key} aria-labelledby={id} data-report-group={g.key}>
                    <DisclosureHeading id={id} controls={`${id}-rows`} label={GROUP_LABEL[g.key]} count={g.items.length} open={open} onToggle={(all) => toggleGroup(g.key, all)} />
                    {open && (
                      <div id={`${id}-rows`} className="-mx-3">
                        {g.items.map((item) => (
                          <ReportRow
                            key={item.playlistId}
                            item={names.has(item.playlistId) ? { ...item, title: names.get(item.playlistId)! } : item}
                            group={g.key}
                            facts={games.get(item.playlistId)}
                            crest={games.get(item.playlistId)?.crest ?? (item.team ? crestOf(item.team.name) : null)}
                            photos={photos}
                            reach={item.reportId ? reach.get(item.reportId) : undefined}
                            renaming={renaming === item.playlistId}
                            onRename={(name) => (name === null ? setRenaming(null) : rename(item, name))}
                            onAction={(a) => act(item, a)}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })
            )}
          </div>
        )}
      </PageContent>

      <Dialog open={!!stopTarget} onOpenChange={(o) => !o && !stopping && setStopTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Stop sharing “{stopTarget?.title}”?</DialogTitle>
            <DialogDescription>The link stops working right away. You can share again with a new link.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={stopping} onClick={() => setStopTarget(null)}>
              Keep sharing
            </Button>
            <Button variant="destructive" size="sm" disabled={stopping} onClick={() => void confirmStop()}>
              {stopping ? "Stopping…" : "Stop sharing"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DeleteReportDialog target={deleteTarget} deleting={deleting} onCancel={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()} />
    </Page>
  );
}

/**
 * The columns every row shares, so days, faces and readings line up down the page. The list is a container
 * (`@container/reports`): below a width the faces go, then the result.
 */
const COL = {
  crest: "w-7 shrink-0",
  day: "w-24 shrink-0",
  faces: "w-32 shrink-0 @max-[50rem]/reports:hidden",
  result: "w-20 shrink-0 @max-[40rem]/reports:hidden",
  reading: "w-40 shrink-0",
} as const;

/** How the report was read, one meaning per state: draft, Seen by on phones, opens of the link, or ended. */
function Reading({ item, reach }: { item: ReportListItem; reach?: { reached: number; opened: number } }) {
  if (item.status === "draft") {
    return (
      <span className="truncate text-callout text-muted-foreground">
        Draft{item.players === 0 ? " · no players" : ""}
      </span>
    );
  }
  if (item.status !== "live") {
    return <span className="truncate text-callout text-muted-foreground">{item.status === "expired" ? "Link expired" : "Sharing stopped"}</span>;
  }
  if (reach && reach.reached > 0) {
    return (
      <span className="flex min-w-0 items-center gap-2 text-callout nums">
        <span className="truncate">
          Seen by {reach.opened} <span className="text-muted-foreground">of {reach.reached}</span>
        </span>
        <ReachBar opened={reach.opened} reached={reach.reached} className="w-8 shrink-0" />
      </span>
    );
  }
  return <span className="truncate text-callout text-muted-foreground nums">{openedLabel(item.opens)}</span>;
}

/**
 * One report in the list, as a line of a fixture list: the opponent's crest (the first face for a report on
 * no team, else a document on a fill), its name, the day of the game, the players by face and number, the
 * result once the game is played (from the space's side), and how it was read. A click opens it; ⋯ and
 * right-click hold the rest; Rename… makes the name a field.
 */
function ReportRow({
  item,
  group,
  facts,
  crest,
  photos,
  reach,
  renaming,
  onRename,
  onAction,
}: {
  item: ReportListItem;
  group: ReportListGroupKey;
  /** Its game in the league's fixtures, once read. */
  facts?: ReportGameFacts;
  crest: string | null;
  photos: ReadonlyMap<string, string>;
  /** The title is a field: Enter or leaving it saves, Esc puts it back (null). */
  renaming: boolean;
  onRename: (name: string | null) => void;
  /** For a report sent to players' phones: how many it reaches, and how many of them opened it. */
  reach?: { reached: number; opened: number };
  onAction: (a: RowAction) => void;
}) {
  const actions = rowActions(item);
  const name = rowName(item);
  // Rename… opens the name field once the menu has let go of the keyboard (a menu keeps focus inside it while
  // open), and the menu doesn't hand the keyboard back to its trigger.
  const toField = useRef(false);
  const choose = (a: RowAction) => {
    if (a === "rename") toField.current = true;
    else onAction(a);
  };
  const keepField = (e: Event) => {
    if (!toField.current) return;
    toField.current = false;
    e.preventDefault();
    onAction("rename");
  };
  const picture = item.team ? (
    <Crest key={crest ?? "none"} url={crest} size={28} />
  ) : (
    <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-fill-2 text-muted-foreground">
      <FileText className="size-3.5" />
    </span>
  );
  const day = item.game ? reportGameDay(item.game.at) : null;
  const score = group === "played" ? facts?.score : null;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div data-report-row={item.playlistId} data-status={item.status} className="group flex min-h-12 items-center gap-1 rounded-lg pr-2 transition-colors duration-100 hover:bg-fill-1 has-[button:active]:bg-fill-2">
          <RowBody renaming={renaming} onOpen={() => onAction("open")}>
            <span className={COL.crest}>{picture}</span>
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {renaming ? (
                <RenameField name={item.title} onDone={onRename} />
              ) : (
                <span data-report-title className="truncate text-sm font-medium text-foreground" title={item.title !== name ? item.title : undefined}>
                  {name}
                </span>
              )}
            </span>
            <span className={cn(COL.day, "truncate text-subheadline text-muted-foreground nums")} title={item.game ? (item.game.home ? "Away" : "Home") : undefined}>
              {day ?? ""}
            </span>
            <span className={cn(COL.faces, "flex items-center")}>
              <ReportFaces faces={item.faces.slice(0, 4)} total={item.players} photos={photos} size={24} />
            </span>
            <span data-result={score ? facts?.outcome ?? "" : undefined} className={cn(COL.result, "text-subheadline nums")}>
              {score && (
                <>
                  <span className={cn("font-semibold", facts?.outcome === "W" ? "text-foreground" : "text-muted-foreground")}>{facts?.outcome ?? "–"}</span>{" "}
                  <span className="text-muted-foreground">
                    {score.own}–{score.their}
                  </span>
                </>
              )}
            </span>
            <span className={cn(COL.reading, "flex min-w-0 items-center")}>
              <Reading item={item} reach={reach} />
            </span>
          </RowBody>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-xs" variant="ghost" aria-label={`More for ${item.title}`} className="shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={keepField}>
              {actions.map((a, i) =>
                a === "-" ? (
                  <DropdownMenuSeparator key={i} />
                ) : (
                  <DropdownMenuItem key={a} className={a === "stop" || a === "delete" ? "text-destructive focus:text-destructive" : undefined} onSelect={() => choose(a)}>
                    {ACTION_LABEL[a]}
                  </DropdownMenuItem>
                ),
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={keepField}>
        {actions.map((a, i) =>
          a === "-" ? (
            <ContextMenuSeparator key={i} />
          ) : (
            <ContextMenuItem key={a} className={a === "stop" || a === "delete" ? "text-destructive focus:text-destructive" : undefined} onSelect={() => choose(a)}>
              {ACTION_LABEL[a]}
            </ContextMenuItem>
          ),
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A row's body: a button that opens the report, or, while its name is typed, a plain row (a field can't sit in a button). */
function RowBody({ renaming, onOpen, children }: { renaming: boolean; onOpen: () => void; children: ReactNode }) {
  const className = "flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg py-2 pl-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection";
  if (renaming) return <div className={className}>{children}</div>;
  return (
    <button type="button" onClick={onOpen} className={className}>
      {children}
    </button>
  );
}

/** The row's name as a field, its text selected: Enter or leaving it saves, Esc puts it back. */
function RenameField({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      autoFocus
      aria-label="Report name"
      value={value}
      maxLength={REPORT_TITLE_MAX}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") {
          e.stopPropagation();
          finish(null);
        }
      }}
      className="-mx-1 h-6 rounded-md bg-card px-1 text-sm font-medium text-foreground ring-2 ring-selection outline-none"
    />
  );
}
