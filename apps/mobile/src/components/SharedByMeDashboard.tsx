import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, View } from "react-native";
import { getMySharedPlaylists, type SharedPlaylist } from "@scoutable/shared/lib/playlists-db";
import { getTeamMembers, type TeamMemberRef } from "@scoutable/shared/lib/teams-db";
import { listPlaylistClipViews, type PlaylistClipView } from "@scoutable/shared/lib/clip-views-db";
import { sendPlaylistReminder } from "@scoutable/shared/lib/reminders-db";
import {
  buildDashboardRows,
  teamFilterOptions,
  filterByTeamAndQuery,
  dashboardCounts,
  summarizeDashboard,
  visibleDashboardRows,
  behindRecipients,
  type DashboardRow,
  type DashboardSort,
  type RecipientRow,
} from "@scoutable/shared/lib/shared-by-me";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { usePlaylists } from "@/lib/playlists-store";
import { successHaptic, selectionHaptic } from "@/lib/haptics";
import { useThemeColors } from "@/lib/theme-context";
import { useLargeText } from "@/lib/a11y";
import { displayStyle, titleStyle } from "@/lib/fonts";
import { pressScale } from "@/lib/motion";
import { useCopy, useLang } from "@/lib/i18n";
import { COACH_COPY, agoPhrase } from "@/lib/i18n/messages/coach";
import { relativeTimeLang } from "@/lib/format-lang";
import { RecipientsSheet } from "@/components/RecipientsSheet";
import { DoneFaces, firstClipUrl } from "@/components/coach/Faces";
import { ClipFrame } from "@/components/media/ClipFrame";
import { ProgressRing } from "@/components/watch/ProgressRing";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon, type IconName } from "@/components/ui/Icon";
import { NoticeRow, TextButton } from "@/components/ui/Row";
import { PopoverMenu } from "@/components/ui/PopoverMenu";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/cn";

export type StatusFilter = "all" | "attention" | "done" | "issues";

export interface DashboardFilters {
  status: StatusFilter;
  team: string;
  sort: DashboardSort;
}

export const NO_DASHBOARD_FILTERS: DashboardFilters = { status: "all", team: "all", sort: "recent" };

/** How many of the dashboard's filters narrow it (sort only orders). */
export function activeDashboardFilterCount(f: DashboardFilters): number {
  return (f.status !== "all" ? 1 : 0) + (f.team !== "all" ? 1 : 0);
}

const SORT_ICON: Record<DashboardSort, IconName> = { recent: "clock", least: "sortLeast", name: "sortName" };

const FRAME_W = 88;
const FRAME_H = 50;

/**
 * The coach's side of sharing, as the web's Shared by me
 * (apps/web/src/components/playlist/SharedByMe.tsx): the latest share as the
 * one hero (its frame, how many have watched it all with their faces, one
 * ink Remind button), the whole picture as one sentence, status and team
 * chips with a quiet sort button, then the other playlists as rows on the
 * page (frame, title, one meta line, who finished, a ring). Opening one shows
 * its recipients in a sheet. The hero is always the latest share whatever the
 * filters say, so the page doesn't jump when a chip is picked. The title
 * bar's filter button still opens the full menu; the search is the screen's
 * floating capsule. All derivation lives in @scoutable/shared/lib/shared-by-me.
 */
export function SharedByMeDashboard({
  query,
  refreshNonce,
  filters,
  onFiltersChange,
  onClearFilters,
  sheetOpen,
  onCloseSheet,
  menuAnchor,
  onRowCountChange,
}: {
  query: string;
  refreshNonce: number;
  filters: DashboardFilters;
  onFiltersChange: (next: DashboardFilters) => void;
  /** Resets the filters and the search. */
  onClearFilters: () => void;
  sheetOpen: boolean;
  onCloseSheet: () => void;
  /** The filter button the menu opens from. */
  menuAnchor: RefObject<View | null>;
  /** How many shared playlists there are (null while loading), so the parent shows its filter button only when there is something to filter. */
  onRowCountChange?: (count: number | null) => void;
}) {
  const colors = useThemeColors();
  const toast = useToast();
  const t = useCopy(COACH_COPY);
  const lang = useLang();
  const { teamMap, memberMap } = usePlaylists();
  const { user, activeOrg, activeOrgId } = useAuth();
  const currentUserId = user?.id ?? null;

  const [shared, setShared] = useState<SharedPlaylist[] | null>(null);
  const [teamMembers, setTeamMembers] = useState<TeamMemberRef[]>([]);
  const [views, setViews] = useState<PlaylistClipView[]>([]);
  // The playlist whose recipients sheet is up (kept while it slides away).
  const [sheetRowId, setSheetRowId] = useState<string | null>(null);
  const [recipientsOpen, setRecipientsOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const sortAnchor = useRef<View | null>(null);
  /** key = `${playlistId}:${userId}` — per-recipient nudge lifecycle. */
  const [remindState, setRemindState] = useState<Map<string, "sending" | "sent">>(new Map());
  const [remindingPlaylistId, setRemindingPlaylistId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getMySharedPlaylists(supabase, activeOrgId ?? undefined).then(async (playlists) => {
      if (cancelled) return;
      const teamIds = [...new Set(playlists.flatMap((p) => p.teamShares.map((t) => t.teamId)))];
      const [members, clipViews] = await Promise.all([
        getTeamMembers(supabase, teamIds),
        listPlaylistClipViews(
          supabase,
          playlists.map((p) => p.id),
        ),
      ]);
      if (cancelled) return;
      setTeamMembers(members);
      setViews(clipViews);
      setShared(playlists);
    });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId, refreshNonce]);

  const rows = useMemo<DashboardRow[]>(
    () => (shared ? buildDashboardRows({ shared, teamMembers, views, memberMap, teamMap, currentUserId }) : []),
    [shared, teamMembers, views, memberMap, teamMap, currentUserId],
  );
  const summary = useMemo(() => summarizeDashboard(rows), [rows]);
  // The sentence of figures: what went out, how much of it, how many came to watch.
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
  const inTeam = useMemo(() => filterByTeamAndQuery(rows, filters.team, query), [rows, filters.team, query]);
  const counts = useMemo(() => dashboardCounts(inTeam), [inTeam]);
  const visibleRows = useMemo(() => visibleDashboardRows(inTeam, filters.status, filters.sort), [inTeam, filters.status, filters.sort]);
  const uploadIssues = rows.filter((r) => r.uploadingCount > 0).length;
  useEffect(() => {
    onRowCountChange?.(shared === null ? null : rows.length);
  }, [shared, rows.length, onRowCountChange]);
  const setStatus = (status: StatusFilter) => onFiltersChange({ ...filters, status });
  const setSort = (sort: DashboardSort) => onFiltersChange({ ...filters, sort });

  async function handleRemind(playlistId: string, recipient: RecipientRow) {
    const key = `${playlistId}:${recipient.userId}`;
    setRemindState((prev) => new Map(prev).set(key, "sending"));
    try {
      await sendPlaylistReminder(supabase, playlistId, recipient.userId);
      setRemindState((prev) => new Map(prev).set(key, "sent"));
      successHaptic();
    } catch (e) {
      setRemindState((prev) => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
      Alert.alert(t.remindOneFailed, (e as Error).message);
    }
  }

  /** Everyone behind on one playlist (its Remind button). */
  async function bulkRemind(targets: { playlistId: string; userId: string }[]) {
    let sent = 0;
    let failed = 0;
    for (const target of targets) {
      try {
        await sendPlaylistReminder(supabase, target.playlistId, target.userId);
        sent++;
        setRemindState((prev) => new Map(prev).set(`${target.playlistId}:${target.userId}`, "sent"));
      } catch (e) {
        // Cooldown hits are expected on repeat taps — not failures.
        if (!(e as Error).message.includes("24 hours")) failed++;
      }
    }
    if (sent > 0) successHaptic();
    if (sent > 0 && failed === 0) {
      toast.show(t.remindedN(sent));
    } else if (sent > 0) {
      toast.show(t.remindedPartial(sent, failed), { tone: "warning" });
    } else if (failed === 0) {
      toast.show(t.alreadyReminded, { tone: "neutral" });
    } else {
      Alert.alert(t.remindFailedTitle, t.remindFailed);
    }
  }

  async function handleRemindPlaylist(row: DashboardRow) {
    if (remindingPlaylistId) return;
    const targets = behindRecipients(row).map((r) => ({ playlistId: row.playlist.id, userId: r.userId }));
    if (targets.length === 0) return;
    setRemindingPlaylistId(row.playlist.id);
    try {
      await bulkRemind(targets);
    } finally {
      setRemindingPlaylistId(null);
    }
  }

  const sortItems = (["recent", "least", "name"] as const).map((value) => ({
    key: value,
    label: t.sort[value],
    icon: SORT_ICON[value],
    checked: filters.sort === value,
    onSelect: () => setSort(value),
  }));

  // The title bar's filter button: what to show, which team, how to sort.
  const filterMenu = (
    <PopoverMenu
      visible={sheetOpen}
      onClose={onCloseSheet}
      anchorRef={menuAnchor}
      accessibilityLabel={t.filters}
      groups={[
        {
          key: "show",
          items: [
            { key: "all", label: t.segAll, icon: "send", count: counts.all, checked: filters.status === "all", onSelect: () => setStatus("all") },
            { key: "attention", label: t.segNotFinished, icon: "circleDashed", count: counts.attention, checked: filters.status === "attention", onSelect: () => setStatus("attention") },
            { key: "done", label: t.segFinished, icon: "checkCircle", count: counts.done, checked: filters.status === "done", onSelect: () => setStatus("done") },
            ...(uploadIssues > 0
              ? [{ key: "issues", label: t.segIssues, icon: "warning" as const, count: uploadIssues, checked: filters.status === "issues", onSelect: () => setStatus("issues") }]
              : []),
          ],
        },
        ...(teamOptions.length > 2
          ? [
              {
                key: "team",
                items: teamOptions.map((o) => ({
                  key: o.value,
                  label: o.label,
                  icon: "team" as const,
                  checked: filters.team === o.value,
                  onSelect: () => onFiltersChange({ ...filters, team: o.value }),
                })),
              },
            ]
          : []),
        { key: "sort", items: sortItems },
      ]}
    />
  );

  if (shared === null) {
    return (
      <View className="items-center justify-center py-20">
        <ActivityIndicator color={colors.mutedForeground} />
      </View>
    );
  }

  if (rows.length === 0) {
    // Staff of a club get pointed at club setup: a new admin's first job is
    // teams and invites, which happen on the web (named in plain text: no
    // link, App Review rejected build 5 over a path to the pricing page).
    const canManageOrg = !!activeOrg && !activeOrg.isPersonal && (activeOrg.role === "coach" || activeOrg.role === "admin");
    return <EmptyState icon="send" title={t.nothingShared} body={canManageOrg ? t.nothingSharedClub : t.nothingSharedBody} />;
  }

  // The hero is always the latest share, whatever the filters say.
  const hero = visibleDashboardRows(rows, "all", "recent")[0] ?? null;
  const listRows = hero ? visibleRows.filter((r) => r.playlist.id !== hero.playlist.id) : visibleRows;
  const sheetRow = rows.find((r) => r.playlist.id === sheetRowId) ?? null;
  const open = (row: DashboardRow) => {
    setSheetRowId(row.playlist.id);
    setRecipientsOpen(true);
  };

  const statusChips = (
    [
      ["all", t.segAll],
      ["attention", t.segNotFinished],
      ["done", t.segFinished],
      ["issues", t.segIssues],
    ] as const
  ).filter(([value]) =>
    value === "all" ? true : value === "issues" ? filters.status === "issues" : counts[value] > 0 || filters.status === value,
  );
  const teamChips = teamOptions.length > 2 ? teamOptions.filter((o) => o.value !== "all") : [];

  return (
    <View>
      {hero ? (
        <HeroCard
          row={hero}
          onOpen={() => open(hero)}
          onRemind={() => handleRemindPlaylist(hero)}
          reminding={remindingPlaylistId === hero.playlist.id}
          remindBusy={remindingPlaylistId !== null}
        />
      ) : null}

      {/* The whole picture as one sentence, and who is behind as a quiet way in. */}
      <View className="px-4 pt-6">
        <Text variant="subheadline" nums className="text-muted-foreground">
          {t.overview(totals.clips, summary.playlists, totals.watchers, summary.recipients)}
        </Text>
        {summary.behind > 0 && filters.status !== "attention" ? (
          <Tappable
            scaleTo={pressScale.button}
            accessibilityRole="button"
            accessibilityHint={t.behindHint}
            onPress={() => {
              selectionHaptic();
              setStatus("attention");
            }}
            className={({ pressed }) => cn("-ml-1.5 mt-0.5 flex-row items-center self-start rounded-md px-1.5 py-1", pressed && "bg-fill-2")}
          >
            <Text variant="subheadline" nums className="font-semibold">
              {t.behind(summary.behind)}
            </Text>
            <Icon name="chevronRight" size={15} color={colors.foreground} style={{ marginLeft: 2 }} />
          </Tappable>
        ) : null}
      </View>

      {uploadIssues > 0 && (
        <NoticeRow
          icon="warning"
          className="pt-3"
          actions={[
            {
              label: filters.status === "issues" ? t.showAll : t.show,
              onPress: () => setStatus(filters.status === "issues" ? "all" : "issues"),
              primary: true,
            },
          ]}
        >
          {t.issues(uploadIssues)}
        </NoticeRow>
      )}

      {rows.length > 1 ? (
        <View className="flex-row items-center pb-1 pt-4">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            accessibilityRole="tablist"
            accessibilityLabel={t.chipsLabel}
            className="flex-1"
            contentContainerClassName="gap-2 pl-4 pr-2"
          >
            {statusChips.map(([value, label]) => (
              <Chip
                key={value}
                label={label}
                on={filters.status === value}
                onPress={() => setStatus(filters.status === value && value !== "all" ? "all" : value)}
              />
            ))}
            {teamChips.map((o) => (
              <Chip
                key={o.value}
                label={o.label}
                on={filters.team === o.value}
                onPress={() => onFiltersChange({ ...filters, team: filters.team === o.value ? "all" : o.value })}
              />
            ))}
          </ScrollView>
          <View ref={sortAnchor} collapsable={false} className="mr-2">
            <Tappable
              scaleTo={pressScale.button}
              accessibilityRole="button"
              accessibilityLabel={`${t.sortLabel}: ${t.sort[filters.sort]}`}
              onPress={() => setSortOpen(true)}
              className={({ pressed }) => cn("h-11 w-11 items-center justify-center rounded-full", pressed && "bg-fill-2")}
            >
              <Icon name={SORT_ICON[filters.sort]} size={19} color={colors.mutedForeground} />
            </Tappable>
          </View>
        </View>
      ) : null}

      {visibleRows.length === 0 ? (
        <EmptyState title={t.nothingHere} body={t.nothingHereBody} action={<TextButton label={t.clearFilters} onPress={onClearFilters} />} />
      ) : (
        <View className="pt-1">
          {listRows.map((row, i) => (
            <View key={row.playlist.id}>
              {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginLeft: 16 + FRAME_W + 12 }} /> : null}
              <PlaylistRow row={row} lang={lang} onOpen={() => open(row)} />
            </View>
          ))}
        </View>
      )}

      {filterMenu}
      <PopoverMenu
        visible={sortOpen}
        onClose={() => setSortOpen(false)}
        anchorRef={sortAnchor}
        accessibilityLabel={t.sortLabel}
        groups={[{ key: "sort", items: sortItems }]}
      />
      <RecipientsSheet
        row={sheetRow}
        visible={recipientsOpen}
        onClose={() => setRecipientsOpen(false)}
        remindState={remindState}
        onRemind={(r) => sheetRow && handleRemind(sheetRow.playlist.id, r)}
        onRemindPlaylist={() => sheetRow && handleRemindPlaylist(sheetRow)}
        remindingPlaylist={!!sheetRow && remindingPlaylistId === sheetRow.playlist.id}
        remindBusy={remindingPlaylistId !== null}
      />
    </View>
  );
}

/** A filter chip: ink when on, a neutral fill when off (FilterChips' look, for two groups in one row). */
function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const colors = useThemeColors();
  return (
    <Tappable
      scaleTo={pressScale.tab}
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      onPress={() => {
        selectionHaptic();
        onPress();
      }}
      style={{
        height: 34,
        paddingHorizontal: 14,
        borderRadius: 17,
        justifyContent: "center",
        backgroundColor: on ? colors.foreground : colors.fill2,
      }}
    >
      <Text variant="subheadline" maxFontSizeMultiplier={1.4} numberOfLines={1} className="font-medium" style={{ color: on ? colors.background : colors.foreground }}>
        {label}
      </Text>
    </Tappable>
  );
}

/** Where a playlist went, in the reader's language: "Superettan Herr, 2 medlemmar". */
function useReach() {
  const t = useCopy(COACH_COPY);
  return (row: DashboardRow) =>
    [...row.teamNames, row.directCount > 0 ? t.membersN(row.directCount) : null].filter(Boolean).join(", ") || t.noRecipients;
}

/**
 * The latest share as the screen's one hero: a real frame from its first
 * clip (16:9, 16 pt corners), the name as a title, one meta line, then how
 * many have watched it all in the display face with their faces, and one ink
 * action: Remind the ones behind, or a quiet "everyone has watched it".
 */
function HeroCard({
  row,
  onOpen,
  onRemind,
  reminding,
  remindBusy,
}: {
  row: DashboardRow;
  onOpen: () => void;
  onRemind: () => void;
  reminding: boolean;
  remindBusy: boolean;
}) {
  const colors = useThemeColors();
  const t = useCopy(COACH_COPY);
  const lang = useLang();
  const largeText = useLargeText();
  const reach = useReach();
  const total = row.recipients.length;
  const behind = behindRecipients(row).length;
  const ago = agoPhrase(row.newestSharedAt, lang);
  const meta = [reach(row), ago ? t.sharedAgo(ago) : null, t.clipsN(row.playableCount)].filter(Boolean).join(" · ");
  const seen = total > 0 ? `${row.completedCount} / ${total} ${t.seenAll}` : "";

  return (
    <View className="px-4 pt-1">
      <Text variant="subheadline" accessibilityRole="header" className="mb-2 font-semibold text-muted-foreground">
        {t.latestLabel}
      </Text>
      <Tappable
        scaleTo={pressScale.control}
        accessibilityRole="button"
        accessibilityLabel={[row.playlist.name, meta, seen].filter(Boolean).join(". ")}
        accessibilityHint={t.showRecipients}
        onPress={onOpen}
      >
        <ClipFrame url={firstClipUrl(row.playlist.items)} radius={16} style={{ width: "100%", aspectRatio: 16 / 9 }} />
        <View className="pt-3">
          <Text numberOfLines={3} maxFontSizeMultiplier={1.3} style={titleStyle(24)}>
            {row.playlist.name}
          </Text>
          <Text variant="subheadline" nums numberOfLines={largeText ? undefined : 1} className="mt-1 text-muted-foreground">
            {meta}
          </Text>
          {row.uploadingCount > 0 ? <UploadWarning count={row.uploadingCount} /> : null}
          {total > 0 ? (
            <View className="mt-2 flex-row flex-wrap items-center gap-x-4 gap-y-2">
              <View className="flex-row items-baseline gap-2">
                <Text nums maxFontSizeMultiplier={1.2} style={[displayStyle(800), { fontSize: 44, lineHeight: 50, color: colors.foreground }]}>
                  {row.completedCount}
                  <Text nums style={[displayStyle(800), { color: colors.mutedForeground }]}>{` / ${total}`}</Text>
                </Text>
                <Text className="text-muted-foreground">{t.seenAll}</Text>
              </View>
              <DoneFaces recipients={row.recipients} playable={row.playableCount} size={28} />
            </View>
          ) : null}
        </View>
      </Tappable>
      {behind > 0 ? (
        <Button
          size="xl"
          className="mt-3"
          loading={reminding}
          disabled={remindBusy && !reminding}
          icon={<Icon name="send" size={17} color={colors.background} />}
          onPress={onRemind}
        >
          {t.remindN(behind)}
        </Button>
      ) : total > 0 ? (
        <View className="mt-2 flex-row items-center gap-1.5">
          <Icon name="check" size={16} strokeWidth={2.25} color={colors.foreground} />
          <Text variant="callout" className="font-medium">
            {t.allSeen}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function UploadWarning({ count }: { count: number }) {
  const colors = useThemeColors();
  const t = useCopy(COACH_COPY);
  return (
    <View className="mt-1 flex-row items-start gap-1.5">
      <Icon name="warning" size={14} color={colors.warning} style={{ marginTop: 2 }} />
      <Text variant="footnote" className="shrink text-muted-foreground">
        {t.notUploaded(count)}
      </Text>
    </View>
  );
}

/**
 * One shared playlist as a row on the page: a frame from its first clip,
 * the name, one meta line (clips · when), who has finished with up to three
 * of their faces, and a small ink ring of the same at the end. Tapping
 * opens its recipients.
 */
function PlaylistRow({ row, lang, onOpen }: { row: DashboardRow; lang: ReturnType<typeof useLang>; onOpen: () => void }) {
  const t = useCopy(COACH_COPY);
  const largeText = useLargeText();
  const total = row.recipients.length;
  const when = relativeTimeLang(row.newestSharedAt, lang);
  const meta = [t.clipsN(row.playableCount), when].filter(Boolean).join(" · ");
  const finished = total > 0 ? t.finishedOf(row.completedCount, total) : t.noRecipients;

  return (
    <Tappable
      scaleTo={pressScale.row}
      accessibilityRole="button"
      accessibilityLabel={`${row.playlist.name}. ${meta}. ${finished}`}
      accessibilityHint={t.showRecipients}
      onPress={onOpen}
      className={({ pressed }) => cn("min-h-[76px] flex-row items-center gap-3 px-4 py-3", pressed && "bg-fill-2")}
    >
      <ClipFrame url={firstClipUrl(row.playlist.items)} radius={10} style={{ width: FRAME_W, height: FRAME_H }} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text variant="body" numberOfLines={largeText ? 2 : 1} className="font-semibold">
          {row.playlist.name}
        </Text>
        <Text variant="footnote" nums numberOfLines={1} className="text-muted-foreground">
          {meta}
        </Text>
        {row.uploadingCount > 0 ? (
          <UploadWarning count={row.uploadingCount} />
        ) : (
          <View className="mt-0.5 flex-row items-center gap-2">
            <Text variant="footnote" nums numberOfLines={1} className="shrink font-semibold">
              {finished}
            </Text>
            <DoneFaces recipients={row.recipients} playable={row.playableCount} max={3} size={20} />
          </View>
        )}
      </View>
      <ProgressRing value={total > 0 ? row.completedCount / total : 0} size={24} />
    </Tappable>
  );
}
