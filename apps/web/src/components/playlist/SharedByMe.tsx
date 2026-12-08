"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check, ChevronRight, Loader2, MoreHorizontal, Send } from "lucide-react";
import { toast } from "sonner";
import {
  behindRecipients,
  buildDashboardRows,
  dashboardCounts,
  filterByTeamAndQuery,
  summarizeDashboard,
  teamFilterOptions,
  visibleDashboardRows,
  type DashboardRow,
  type DashboardSort,
  type DashboardStatusFilter,
  type RecipientRow,
} from "@scoutable/shared/lib/shared-by-me";
import type { SharedPlaylist } from "@scoutable/shared/lib/playlists-db";
import { getTeamMembers, type TeamMemberRef } from "@scoutable/shared/lib/teams-db";
import type { Playlist } from "@scoutable/shared/types/match";
import type { OrgTeam, UserProfile } from "@scoutable/shared/types/org";
import { createClient } from "@/lib/supabase/client";
import { listPlaylistClipViews, type PlaylistClipView } from "@/lib/clip-views-db";
import { sendPlaylistReminder } from "@/lib/reminders-db";
import { trackEvent } from "@/lib/analytics";
import { springs } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useCopy, useLang } from "@/lib/i18n";
import { COACH_COPY, formatAgo, localeOf } from "@/lib/i18n/messages/coach";
import { EmptyState } from "@/components/empty-state";
import { FigureLine } from "@/components/stat-cells";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Callout } from "@/components/ui/group";
import { HairlineList } from "@/components/ui/hairline-list";
import { PopUpButton } from "@/components/ui/pop-up-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { PersonAvatar } from "@/components/person-avatar";

/**
 * Finished, in progress and not started on one track: the lighter part is
 * started-but-not-finished. Neutral ink, not the accent: the page's one
 * colour belongs to its one action. Both layers move with transforms.
 */
function WatchBar({ done, started, total, className }: { done: number; started: number; total: number; className?: string }) {
  const f = (n: number) => (total > 0 ? Math.min(1, n / total) : 0);
  return (
    <div className={cn("relative h-1 overflow-hidden rounded-full bg-fill-2", className)} aria-hidden>
      <div
        className="absolute inset-0 origin-left rounded-full bg-foreground/25 transition-transform duration-300 ease-spring"
        style={{ transform: `scaleX(${f(started)})` }}
      />
      <div
        className="absolute inset-0 origin-left rounded-full bg-foreground/80 transition-transform duration-300 ease-spring"
        style={{ transform: `scaleX(${f(done)})` }}
      />
    </div>
  );
}

/** Up to three of the people a playlist reaches, their faces overlapping: who it is for, at a glance. */
function RecipientFaces({ recipients }: { recipients: RecipientRow[] }) {
  if (recipients.length === 0) return null;
  const shown = recipients.slice(0, 3);
  return (
    <span className="flex -space-x-2" aria-hidden>
      {shown.map((r) => (
        <PersonAvatar key={r.userId} name={r.name} url={r.avatarUrl} className="size-8 ring-2 ring-background" />
      ))}
    </span>
  );
}

/** Stops a click on a row's own controls (or their portalled menus) from also toggling the row. */
function Inert({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={className} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </span>
  );
}

/**
 * The coach's side of sharing: every playlist they own that reaches a team
 * or a player, with who has watched what. One line of figures leads, then
 * the playlists as rows on the page. Reads recipients' clip_views through
 * the owner-read RLS added for exactly this surface; the derivations (rows,
 * counts, filters, who is behind) live in @scoutable/shared/lib/shared-by-me.
 */
export function SharedByMe({
  shared,
  memberMap,
  teamMap,
  currentUserId,
  query,
  onClearQuery,
  onOpenPlaylist,
  onManageShare,
}: {
  /**
   * The coach's shared playlists, owned by the page; null while it loads.
   * The page holds them so the full nested payload is fetched once, not on
   * every mount and switch of view.
   */
  shared: SharedPlaylist[] | null;
  memberMap: Map<string, UserProfile>;
  teamMap: Map<string, OrgTeam>;
  currentUserId: string | null;
  /** From the toolbar's search field. */
  query: string;
  /** Empties that field: Clear filters clears the search too. */
  onClearQuery: () => void;
  /** Opens the playlist in the page's watch view (?p= routing): see it as players do. */
  onOpenPlaylist: (id: string) => void;
  onManageShare: (pl: Playlist) => void;
}) {
  const t = useCopy(COACH_COPY);
  const { lang } = useLang();
  const [teamMembers, setTeamMembers] = useState<TeamMemberRef[]>([]);
  const [views, setViews] = useState<PlaylistClipView[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Filter and sort answer the coach's standing questions: "who hasn't
  // watched?" (status), "just this team" (team), "what needs chasing first" (sort).
  const [statusFilter, setStatusFilter] = useState<DashboardStatusFilter>("all");
  const [teamFilter, setTeamFilter] = useState("all");
  const [sort, setSort] = useState<DashboardSort>("recent");
  /** key = `${playlistId}:${userId}`, each recipient's nudge. */
  const [remindState, setRemindState] = useState<Map<string, "sending" | "sent">>(new Map());
  const [remindingPlaylistId, setRemindingPlaylistId] = useState<string | null>(null);

  // Keyed on the id sets, so an unrelated re-render doesn't refetch.
  const isLoading = shared === null;
  const sharedIdsKey = (shared ?? []).map((p) => p.id).join(",");
  const teamIdsKey = [...new Set((shared ?? []).flatMap((p) => p.teamShares.map((t) => t.teamId)))].sort().join(",");

  useEffect(() => {
    if (isLoading) return;
    let cancelled = false;
    const playlistIds = sharedIdsKey ? sharedIdsKey.split(",") : [];
    const teamIds = teamIdsKey ? teamIdsKey.split(",") : [];
    Promise.all([getTeamMembers(createClient(), teamIds), listPlaylistClipViews(playlistIds)])
      .then(([members, clipViews]) => {
        if (cancelled) return;
        setTeamMembers(members);
        setViews(clipViews);
      })
      .catch((e) => console.error("SharedByMe recipients:", e));
    return () => {
      cancelled = true;
    };
  }, [isLoading, sharedIdsKey, teamIdsKey]);

  const rows = useMemo<DashboardRow[]>(
    () => (shared ? buildDashboardRows({ shared, teamMembers, views, memberMap, teamMap, currentUserId }) : []),
    [shared, teamMembers, views, memberMap, teamMap, currentUserId],
  );
  const summary = useMemo(() => summarizeDashboard(rows), [rows]);
  // The line of figures: what went out, how much of it, and how many came to watch.
  const totals = useMemo(() => {
    const watchers = new Set<string>();
    let clips = 0;
    for (const r of rows) {
      clips += r.playableCount;
      for (const rec of r.recipients) if (rec.watched > 0) watchers.add(rec.userId);
    }
    return { clips, watchers: watchers.size };
  }, [rows]);
  const teamOptions = useMemo(
    () =>
      teamFilterOptions(rows, teamMap).map((o) => ({
        value: o.value,
        label: o.value === "all" ? t.allTeams : o.value === "direct" ? t.direct : o.label,
      })),
    [rows, teamMap, t],
  );
  const inTeam = useMemo(() => filterByTeamAndQuery(rows, teamFilter, query), [rows, teamFilter, query]);
  const counts = useMemo(() => dashboardCounts(inTeam), [inTeam]);
  const visibleRows = useMemo(() => visibleDashboardRows(inTeam, statusFilter, sort), [inTeam, statusFilter, sort]);

  async function handleRemind(playlistId: string, recipient: RecipientRow) {
    const key = `${playlistId}:${recipient.userId}`;
    setRemindState((prev) => new Map(prev).set(key, "sending"));
    try {
      await sendPlaylistReminder(playlistId, recipient.userId);
      trackEvent("reminder_sent", { bulk: false, count: 1 });
      setRemindState((prev) => new Map(prev).set(key, "sent"));
      toast.success(t.remindedToast(recipient.name));
    } catch (e) {
      setRemindState((prev) => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
      toast.error((e as Error).message);
    }
  }

  /**
   * Reminds everyone on one playlist who hasn't finished it. Per playlist,
   * never across the dashboard: a blast nudged players about weeks-old
   * playlists.
   */
  async function handleRemindPlaylist(row: DashboardRow) {
    if (remindingPlaylistId) return;
    const targets = behindRecipients(row).map((r) => ({ playlistId: row.playlist.id, userId: r.userId }));
    if (targets.length === 0) return;
    setRemindingPlaylistId(row.playlist.id);
    try {
      let sent = 0;
      let failed = 0;
      for (const target of targets) {
        try {
          await sendPlaylistReminder(target.playlistId, target.userId);
          sent++;
          setRemindState((prev) => new Map(prev).set(`${target.playlistId}:${target.userId}`, "sent"));
        } catch (e) {
          // Cooldown hits are expected on repeat clicks, not failures.
          if (!(e as Error).message.includes("24 hours")) failed++;
        }
      }
      trackEvent("reminder_sent", { bulk: true, count: targets.length });
      if (sent > 0 && failed === 0) toast.success(t.remindedN(sent));
      else if (sent > 0) toast.warning(t.remindedPartial(sent, failed));
      else if (failed === 0) toast.info(t.alreadyReminded);
      else toast.error(t.remindFailed);
    } finally {
      setRemindingPlaylistId(null);
    }
  }

  function copyLink(row: DashboardRow) {
    navigator.clipboard
      .writeText(`${window.location.origin}/my-playlists?p=${row.playlist.id}`)
      .then(() => toast.success(t.linkCopied))
      .catch(() => toast.error(t.linkCopyFailed));
  }

  if (shared === null) {
    return (
      <div className="flex flex-col gap-6" aria-busy>
        <div className="h-10 w-72 max-w-full rounded-md bg-fill-1 motion-safe:animate-pulse" />
        <HairlineList>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex min-h-[60px] items-center gap-3 px-4 lg:px-1">
              <div className="h-3 w-40 rounded bg-fill-2 motion-safe:animate-pulse" />
              <div className="ml-auto h-1 w-28 rounded bg-fill-2" />
            </div>
          ))}
        </HairlineList>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<Send />}
        title={t.nothingShared}
        body={t.nothingSharedBody}
        action={
          <Button variant="outline" size="sm" asChild>
            <a href={t.downloadHref} target="_blank" rel="noreferrer">
              {t.getApp}
            </a>
          </Button>
        }
      />
    );
  }

  const withIssues = rows.filter((r) => r.uploadingCount > 0).length;

  const remindPlaylistButton = (row: DashboardRow, behind: number) => (
    <Button
      size="xs"
      variant="ghost"
      disabled={remindingPlaylistId !== null}
      onClick={() => handleRemindPlaylist(row)}
      title={t.remindTitle(behind)}
    >
      {remindingPlaylistId === row.playlist.id ? <Loader2 className="animate-spin" /> : <Send />}
      {t.remind} <span className="nums">{behind}</span>
    </Button>
  );

  const remindRecipientButton = (row: DashboardRow, r: RecipientRow) => {
    const reminded = remindState.get(`${row.playlist.id}:${r.userId}`);
    return reminded === "sent" ? (
      <span className="flex items-center gap-1 text-callout text-muted-foreground">
        <Check className="size-3.5" />
        {t.reminded}
      </span>
    ) : (
      <Button size="xs" variant="ghost" disabled={reminded === "sending"} onClick={() => handleRemind(row.playlist.id, r)}>
        {reminded === "sending" ? <Loader2 className="animate-spin" /> : <Send />}
        {t.remind}
      </Button>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-1.5">
        <FigureLine
          locale={localeOf(lang)}
          figures={[
            { value: summary.playlists, label: t.figPlaylists(summary.playlists) },
            { value: totals.clips, label: t.figClips(totals.clips) },
            { value: totals.watchers, label: t.figWatched(totals.watchers) },
          ]}
        />
        {summary.behind > 0 && (
          <button
            type="button"
            onClick={() => setStatusFilter("attention")}
            title={t.behindTitle}
            className="-ml-1.5 rounded-md px-1.5 py-0.5 text-callout text-muted-foreground outline-none transition-colors duration-100 hover:bg-fill-1 hover:text-foreground active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-selection"
          >
            {t.behind(summary.behind)}
            <ChevronRight className="ml-0.5 inline size-3.5 align-[-2px]" aria-hidden />
          </button>
        )}
      </div>

      {withIssues > 0 && (
        <Callout
          tone="warning"
          icon={<AlertTriangle />}
          action={
            <Button size="xs" variant="ghost" onClick={() => setStatusFilter(statusFilter === "issues" ? "all" : "issues")}>
              {statusFilter === "issues" ? t.showAll : t.show}
            </Button>
          }
        >
          {t.issues(withIssues)}
        </Callout>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          aria-label={t.show}
          // While the callout's "Show" filters to upload issues, no segment is on.
          value={statusFilter}
          onValueChange={setStatusFilter}
          options={[
            { value: "all", label: <>{t.segAll} <span className="opacity-60 nums">{counts.all}</span></> },
            { value: "attention", label: <>{t.segNotFinished} <span className="opacity-60 nums">{counts.attention}</span></> },
            { value: "done", label: <>{t.segFinished} <span className="opacity-60 nums">{counts.done}</span></> },
          ]}
        />
        <div className="ml-auto flex items-center gap-2">
          {teamOptions.length > 2 && (
            <PopUpButton size="sm" aria-label={t.team} align="end" value={teamFilter} onValueChange={setTeamFilter} options={teamOptions} />
          )}
          <PopUpButton
            size="sm"
            aria-label={t.sortLabel}
            align="end"
            value={sort}
            onValueChange={setSort}
            options={(["recent", "least", "name"] as const).map((value) => ({ value, label: t.sort[value] }))}
          />
        </div>
      </div>

      {visibleRows.length === 0 ? (
        <EmptyState
          title={t.nothingHere}
          body={t.nothingHereBody}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setStatusFilter("all");
                setTeamFilter("all");
                onClearQuery();
              }}
            >
              {t.clearFilters}
            </Button>
          }
        />
      ) : (
        <HairlineList>
          {visibleRows.map((row) => {
            const expanded = expandedId === row.playlist.id;
            const total = row.recipients.length;
            const behind = behindRecipients(row).length;
            const reach = [...row.teamNames, row.directCount > 0 ? t.membersN(row.directCount) : null].filter(Boolean).join(", ");
            const when = formatAgo(row.newestSharedAt, lang);
            const toggle = () => setExpandedId(expanded ? null : row.playlist.id);
            const finished = total > 0 ? t.finishedOf(row.completedCount, total) : t.noRecipients;
            return (
              <div key={row.playlist.id}>
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={expanded}
                  aria-label={`${row.playlist.name}. ${expanded ? t.hideRecipients : t.showRecipients}`}
                  onClick={toggle}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggle();
                    }
                  }}
                  className={cn(
                    "flex min-h-[64px] cursor-default items-center gap-3 px-4 py-2.5 outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection lg:px-1",
                    expanded && "bg-fill-1",
                  )}
                >
                  <span className="hidden shrink-0 sm:flex sm:w-[72px]">
                    <RecipientFaces recipients={row.recipients} />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[15px] font-semibold text-foreground">{row.playlist.name}</span>
                    <span className="truncate text-callout text-muted-foreground nums">
                      {[reach || t.noRecipients, when && t.sharedAgo(when), t.clipsN(row.playableCount)].filter(Boolean).join(" · ")}
                    </span>
                    {row.uploadingCount > 0 && (
                      <span className="mt-0.5 flex items-center gap-1 text-callout text-warning">
                        <AlertTriangle className="size-3.5 shrink-0" />
                        {t.notUploaded(row.uploadingCount)}
                      </span>
                    )}
                  </div>
                  {/* Beside the title from sm; on a phone they take a line of their own. */}
                  <div className="hidden w-32 shrink-0 flex-col items-end gap-1.5 sm:flex">
                    <span className="text-callout text-muted-foreground nums">{finished}</span>
                    <WatchBar done={row.completedCount} started={row.startedCount} total={total} className="w-full" />
                  </div>
                  <Inert className="hidden w-28 shrink-0 justify-end sm:flex">{behind > 0 && remindPlaylistButton(row, behind)}</Inert>
                  <Inert className="shrink-0">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-xs" variant="ghost" aria-label={t.more}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => onOpenPlaylist(row.playlist.id)}>{t.watchAsPlayer}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => copyLink(row)}>{t.copyLink}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => onManageShare(row.playlist)}>{t.share}</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </Inert>
                </div>
                <div className="flex items-center gap-3 px-4 pb-3 sm:hidden">
                  <WatchBar done={row.completedCount} started={row.startedCount} total={total} className="flex-1" />
                  <span className="shrink-0 text-callout text-muted-foreground nums">{finished}</span>
                  {behind > 0 && remindPlaylistButton(row, behind)}
                </div>

                <AnimatePresence initial={false}>
                  {expanded && (
                    <motion.div
                      key="recipients"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={springs.standard}
                      className="overflow-hidden"
                    >
                      <div className="pb-2">
                        {row.recipients.length === 0 ? (
                          <p className="px-4 py-2 text-callout text-muted-foreground sm:pl-[100px] lg:pl-[88px]">{t.noRecipientsYet}</p>
                        ) : (
                          row.recipients.map((r) => {
                            const done = row.playableCount > 0 && r.watched >= row.playableCount;
                            const started = r.watched > 0;
                            const activity = formatAgo(r.lastActivity, lang);
                            const status = done ? t.statusDone : started ? t.statusStarted : t.statusNotStarted;
                            const progress = (
                              <>
                                <WatchBar done={r.watched} started={r.watched} total={row.playableCount} className="flex-1" />
                                <span className="text-subheadline text-muted-foreground nums">
                                  {r.watched}/{row.playableCount}
                                </span>
                              </>
                            );
                            return (
                              <div
                                key={r.userId}
                                className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 sm:min-h-11 sm:flex-nowrap sm:py-1.5 sm:pl-[100px] lg:pr-1 lg:pl-[88px]"
                              >
                                <PersonAvatar name={r.name} url={r.avatarUrl} className="size-7" />
                                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{r.name}</span>
                                <span className="hidden w-28 shrink-0 items-center gap-2 sm:flex">{progress}</span>
                                <span className={cn("shrink-0 text-callout sm:w-24", done ? "font-medium text-foreground" : "text-muted-foreground")}>
                                  {status}
                                </span>
                                <span className="hidden w-24 shrink-0 text-right text-subheadline text-muted-foreground nums sm:block">
                                  {activity ?? "—"}
                                </span>
                                <span className="hidden w-24 shrink-0 justify-end sm:flex">{!done && remindRecipientButton(row, r)}</span>
                                {/* A phone's second line: progress, last activity, Remind. */}
                                <div className="flex w-full items-center gap-2 pl-10 sm:hidden">
                                  {progress}
                                  <span className="shrink-0 text-subheadline text-muted-foreground nums">{activity ?? t.noActivity}</span>
                                  {!done && remindRecipientButton(row, r)}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </HairlineList>
      )}
    </div>
  );
}
