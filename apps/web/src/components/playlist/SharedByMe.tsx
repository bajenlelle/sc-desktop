"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ArrowUpDown, Check, ChevronDown, ChevronRight, Loader2, MoreHorizontal, Send } from "lucide-react";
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
import { COACH_COPY, formatAgo } from "@/lib/i18n/messages/coach";
import { EmptyState } from "@/components/empty-state";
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
import { PersonAvatar } from "@/components/person-avatar";
import { ProgressRing } from "@/components/ui/progress-ring";
import { ClipFrame } from "./clip-frame";

/** The first clip a recipient can play: the playlist's picture. */
function firstClipUrl(row: DashboardRow): string | null {
  for (const item of row.playlist.items) if (item.type === "clip" && item.r2Url) return item.r2Url;
  return null;
}

/** Faces of the people who have watched it all, overlapping, with "+n" past five. */
function DoneFaces({ recipients, playable, large = false, max = 5 }: { recipients: RecipientRow[]; playable: number; large?: boolean; max?: number }) {
  const done = recipients.filter((r) => playable > 0 && r.watched >= playable);
  if (done.length === 0) return null;
  const shown = done.slice(0, max);
  return (
    <span className="flex items-center" aria-hidden>
      <span className="flex -space-x-1.5">
        {shown.map((r) => (
          <PersonAvatar key={r.userId} name={r.name} url={r.avatarUrl} className={cn("ring-2 ring-background", large ? "size-7" : "size-[22px]")} />
        ))}
      </span>
      {done.length > shown.length && <span className="ml-1.5 text-caption text-muted-foreground nums">+{done.length - shown.length}</span>}
    </span>
  );
}

/**
 * A recipient as a face with their progress drawn round it: a full ink ring
 * and a check when they've watched it all, part of a ring when they've
 * started, a faint ring when they haven't.
 */
function PersonRing({ r, playable }: { r: RecipientRow; playable: number }) {
  const size = 52;
  const stroke = 3;
  const radius = (size - stroke) / 2;
  const v = playable > 0 ? Math.min(1, r.watched / playable) : 0;
  const done = v >= 1;
  return (
    <span className="relative flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} className="stroke-fill-3" />
        {v > 0 && (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray="1 1"
            initial={{ strokeDashoffset: 1 }}
            animate={{ strokeDashoffset: 1 - v }}
            transition={springs.gentle}
            className="stroke-foreground"
          />
        )}
      </svg>
      <PersonAvatar name={r.name} url={r.avatarUrl} className={cn("size-[42px]", !done && v === 0 && "opacity-60")} />
      {done && (
        <span className="absolute -right-0.5 -bottom-0.5 flex size-[18px] items-center justify-center rounded-full bg-foreground text-background ring-2 ring-background">
          <Check className="size-2.5 stroke-[3.5]" />
        </span>
      )}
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
        ghost="rows"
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

  // The hero is always the latest share, whatever the filters say: filters
  // narrow the list under it, so the chips never jump when one is picked.
  const hero = visibleDashboardRows(rows, "all", "recent")[0] ?? null;
  const listRows = hero ? visibleRows.filter((r) => r.playlist.id !== hero.playlist.id) : visibleRows;
  const chip = (on: boolean) =>
    cn(
      "h-8 shrink-0 rounded-full px-3.5 text-[14px] font-medium outline-none transition-[background-color,color,transform] duration-100 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-selection",
      on ? "bg-foreground text-background" : "bg-fill-1 text-foreground hover:bg-fill-2",
    );
  const reachOf = (row: DashboardRow) =>
    [...row.teamNames, row.directCount > 0 ? t.membersN(row.directCount) : null].filter(Boolean).join(", ") || t.noRecipients;

  const moreMenu = (row: DashboardRow) => (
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
  );

  /** Who it reached, as faces with their progress round them; the ones behind first, each a menu to remind them. */
  const recipientsPanel = (row: DashboardRow, remindAll = true) => {
    const behind = behindRecipients(row).length;
    const ordered = [...row.recipients].sort((a, b) => a.watched - b.watched || a.name.localeCompare(b.name, "sv"));
    return (
      <div className="px-4 pt-1 pb-4 lg:px-1">
        {row.recipients.length === 0 ? (
          <p className="py-2 text-callout text-muted-foreground">{t.noRecipientsYet}</p>
        ) : (
          <>
            {behind > 0 && remindAll && (
              <Button
                size="sm"
                disabled={remindingPlaylistId !== null}
                onClick={() => handleRemindPlaylist(row)}
                className="mb-4"
              >
                {remindingPlaylistId === row.playlist.id ? <Loader2 className="animate-spin" /> : <Send />}
                {t.remindTitle(behind)}
              </Button>
            )}
            <div className="grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-6">
              {ordered.map((r) => {
                const done = row.playableCount > 0 && r.watched >= row.playableCount;
                const first = r.name.split(/\s+/)[0] ?? r.name;
                const reminded = remindState.get(`${row.playlist.id}:${r.userId}`);
                const activity = formatAgo(r.lastActivity, lang);
                const face = (
                  <span className="flex flex-col items-center gap-1.5">
                    <PersonRing r={r} playable={row.playableCount} />
                    <span className="max-w-full truncate text-[13px] font-medium text-foreground">{first}</span>
                    <span className="text-caption text-muted-foreground nums">
                      {reminded === "sent" ? t.reminded : `${r.watched}/${row.playableCount}`}
                    </span>
                  </span>
                );
                if (done) return <div key={r.userId} title={r.name}>{face}</div>;
                return (
                  <DropdownMenu key={r.userId}>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="rounded-[12px] py-1 outline-none transition-[background-color,transform] duration-100 hover:bg-fill-1 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-selection"
                        aria-label={`${r.name}, ${t.watchedOfClips(r.watched, row.playableCount)}`}
                      >
                        {face}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="center">
                      <div className="px-2 pt-1 pb-1.5 text-callout text-muted-foreground">
                        <span className="block font-semibold text-foreground">{r.name}</span>
                        {t.watchedOfClips(r.watched, row.playableCount)} · {activity ? t.lastActive(activity) : t.noActivity}
                      </div>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={reminded !== undefined} onSelect={() => handleRemind(row.playlist.id, r)}>
                        <Send />
                        {reminded === "sent" ? t.reminded : t.remindPerson(first)}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                );
              })}
            </div>
          </>
        )}
      </div>
    );
  };

  const expandable = (row: DashboardRow, body: React.ReactNode) => {
    const expanded = expandedId === row.playlist.id;
    return (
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
            {body}
          </motion.div>
        )}
      </AnimatePresence>
    );
  };

  const toggleRow = (row: DashboardRow) => setExpandedId(expandedId === row.playlist.id ? null : row.playlist.id);
  const rowKeys = (row: DashboardRow) => (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleRow(row);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* The latest share as the hero: its picture, how many have watched it all, one action. */}
      {hero && (
        <section className="space-y-3">
          <p className="text-subheadline font-semibold text-muted-foreground">{t.latestLabel}</p>
          <div
            role="button"
            tabIndex={0}
            aria-expanded={expandedId === hero.playlist.id}
            aria-label={`${hero.playlist.name}. ${expandedId === hero.playlist.id ? t.hideRecipients : t.showRecipients}`}
            onClick={() => toggleRow(hero)}
            onKeyDown={rowKeys(hero)}
            className="block cursor-default rounded-[16px] outline-none focus-visible:ring-2 focus-visible:ring-selection sm:grid sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] sm:items-center sm:gap-6"
          >
            <ClipFrame url={firstClipUrl(hero)} rounded="rounded-[16px]" className="aspect-video w-full" />
            <div className="min-w-0">
            <div className="flex items-start gap-3 pt-3 sm:pt-0">
              <div className="min-w-0 flex-1">
                <h2 className="type-title text-[24px] text-foreground [overflow-wrap:anywhere]">{hero.playlist.name}</h2>
                <p className="mt-0.5 text-callout text-muted-foreground nums">
                  {[reachOf(hero), formatAgo(hero.newestSharedAt, lang) && t.sharedAgo(formatAgo(hero.newestSharedAt, lang)!), t.clipsN(hero.playableCount)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {moreMenu(hero)}
            </div>
            {hero.uploadingCount > 0 && (
              <p className="mt-1 flex items-center gap-1 text-callout text-warning">
                <AlertTriangle className="size-3.5 shrink-0" />
                {t.notUploaded(hero.uploadingCount)}
              </p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3">
              <p className="flex items-baseline gap-2">
                <span className="type-hero text-[44px] text-foreground">
                  {hero.completedCount}
                  <span className="text-muted-foreground"> / {hero.recipients.length}</span>
                </span>
                <span className="text-body text-muted-foreground">{t.seenAll}</span>
              </p>
              <DoneFaces recipients={hero.recipients} playable={hero.playableCount} large />
              <Inert className="ml-auto">
                {behindRecipients(hero).length > 0 ? (
                  <Button disabled={remindingPlaylistId !== null} onClick={() => handleRemindPlaylist(hero)}>
                    {remindingPlaylistId === hero.playlist.id ? <Loader2 className="animate-spin" /> : <Send />}
                    {t.remindN(behindRecipients(hero).length)}
                  </Button>
                ) : hero.recipients.length > 0 ? (
                  <span className="flex items-center gap-1.5 text-callout font-medium text-foreground">
                    <Check className="size-4" />
                    {t.allSeen}
                  </span>
                ) : null}
              </Inert>
            </div>
            </div>
          </div>
          {expandable(hero, recipientsPanel(hero, false))}
        </section>
      )}

      {/* The whole picture as one sentence, and who is behind as a quiet way in. */}
      <div className="space-y-0.5">
        <p className="text-callout text-muted-foreground nums">{t.overview(totals.clips, summary.playlists, totals.watchers, summary.recipients)}</p>
        {summary.behind > 0 && (
          <button
            type="button"
            onClick={() => setStatusFilter("attention")}
            title={t.behindTitle}
            className="-ml-1.5 rounded-md px-1.5 py-0.5 text-callout font-medium text-foreground outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-selection"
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

      <div className="flex items-center gap-2">
        <div className="-mx-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label={t.show}>
          {(
            [
              ["all", t.segAll],
              ["attention", t.segNotFinished],
              ["done", t.segFinished],
            ] as const
          ).map(([value, label]) =>
            value === "all" || counts[value] > 0 || statusFilter === value ? (
              <button key={value} type="button" role="tab" aria-selected={statusFilter === value} className={chip(statusFilter === value)} onClick={() => setStatusFilter(value)}>
                {label}
              </button>
            ) : null,
          )}
          {teamOptions.length > 2 &&
            teamOptions
              .filter((o) => o.value !== "all")
              .map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="tab"
                  aria-selected={teamFilter === o.value}
                  className={chip(teamFilter === o.value)}
                  onClick={() => setTeamFilter(teamFilter === o.value ? "all" : o.value)}
                >
                  {o.label}
                </button>
              ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" className="shrink-0 gap-1 px-2 text-muted-foreground" aria-label={`${t.sortLabel}: ${t.sort[sort]}`}>
              <ArrowUpDown className="size-4 sm:hidden" />
              <span className="hidden sm:inline">{t.sort[sort]}</span>
              <ChevronDown className="hidden size-3.5 sm:block" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(["recent", "least", "name"] as const).map((value) => (
              <DropdownMenuItem key={value} onSelect={() => setSort(value)}>
                {sort === value ? <Check /> : <span className="size-4" />}
                {t.sort[value]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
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
        listRows.length > 0 && (
          <HairlineList>
            {listRows.map((row) => {
              const expanded = expandedId === row.playlist.id;
              const total = row.recipients.length;
              const when = formatAgo(row.newestSharedAt, lang);
              return (
                <div key={row.playlist.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={expanded}
                    aria-label={`${row.playlist.name}. ${expanded ? t.hideRecipients : t.showRecipients}`}
                    onClick={() => toggleRow(row)}
                    onKeyDown={rowKeys(row)}
                    className={cn(
                      "flex min-h-[76px] cursor-default items-center gap-3 px-4 py-3 outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection lg:px-1",
                      expanded && "bg-fill-1",
                    )}
                  >
                    <ClipFrame url={firstClipUrl(row)} className="h-[50px] w-[88px]" />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate text-[15px] font-semibold text-foreground">{row.playlist.name}</span>
                      <span className="truncate text-callout text-muted-foreground nums">
                        {[t.clipsN(row.playableCount), when].filter(Boolean).join(" · ")}
                      </span>
                      {row.uploadingCount > 0 ? (
                        <span className="flex items-center gap-1 text-callout text-warning">
                          <AlertTriangle className="size-3.5 shrink-0" />
                          {t.notUploaded(row.uploadingCount)}
                        </span>
                      ) : (
                        <span className="flex items-center gap-2">
                          <span className="shrink-0 whitespace-nowrap text-callout font-semibold text-foreground nums">{total > 0 ? t.finishedOf(row.completedCount, total) : t.noRecipients}</span>
                          <DoneFaces recipients={row.recipients} playable={row.playableCount} max={3} />
                        </span>
                      )}
                    </div>
                    <ProgressRing value={total > 0 ? row.completedCount / total : 0} size={24} label={total > 0 ? t.finishedOf(row.completedCount, total) : t.noRecipients} />
                    {moreMenu(row)}
                  </div>
                  {expandable(row, recipientsPanel(row))}
                </div>
              );
            })}
          </HairlineList>
        )
      )}
    </div>
  );
}
