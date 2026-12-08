"use client";

import { useCallback, useMemo, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { sharerFilterOptions } from "@scoutable/shared/lib/playlist-feed";
import { canScrubPlaylist, isMultiGame } from "@scoutable/shared/lib/watch-queue";
import { isClipItem, type Playlist } from "@scoutable/shared/types/match";
import { choiceFor } from "@scoutable/shared/lib/league-teams";
import type { FeedPlaylist } from "@scoutable/shared/lib/playlist-feed";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";
import { useAuth } from "@/components/auth-context";
import { AdminSetupCard } from "@/components/admin-setup-card";
import { EMPTY_FEED_FILTERS, PlaylistFeed, type FeedFilters } from "@/components/playlist/PlaylistFeed";
import { SharedByMe } from "@/components/playlist/SharedByMe";
import { ShareRecipients } from "@/components/playlist/share-recipients";
import { useSharedPlaylists } from "@/components/playlist/use-shared-playlists";
import { WatchView } from "@/components/playlist/watch-view";
import { BackButton } from "@/components/shell/back-button";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Callout } from "@/components/ui/group";
import { PopUpButton } from "@/components/ui/pop-up-button";
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { WelcomeCard } from "@/components/welcome-card";
import { GetTheAppBanner } from "@/components/get-the-app-banner";
import { TeamCrest } from "@/components/team-picker";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";
import { useMyTeam } from "@/lib/my-team";

/**
 * Playlists shared with the user (and, for coaches, the ones they share):
 * the feed, the coach's sharing dashboard, and the watch view for the
 * playlist named in ?p=.
 */
export default function MyPlaylistsPage() {
  const { activeOrgRole, isPlayerOnly, myOrgs, profile } = useAuth();
  const {
    loading,
    selectedId,
    selected,
    openPlaylist,
    resumePlaylist,
    autoplay,
    consumeAutoplay,
    watchItems,
    startKey,
    matchLookup,
    feedItems,
    sourceOptions,
    sharedOutPlaylists,
    shareTo,
    isClipWatched,
    recordWatched,
    selectedProgress,
    currentUserId,
    userRole,
    allOrgTeams,
    teamMap,
    memberMap,
  } = useSharedPlaylists();

  const [shareTarget, setShareTarget] = useState<Playlist | null>(null);
  // Which perspective a coach is on: their sharing dashboard or the
  // received-playlists view. Players never see the switch.
  const [coachTab, setCoachTab] = useState<"by-me" | "with-me">("by-me");
  const [feedFilters, setFeedFilters] = useState<FeedFilters>(EMPTY_FEED_FILTERS);
  const [dashboardQuery, setDashboardQuery] = useState("");
  const [shareTeamIds, setShareTeamIds] = useState<Set<string>>(new Set());
  const [shareUserIds, setShareUserIds] = useState<Set<string>>(new Set());
  const [sharing, setSharing] = useState(false);

  const t = useCopy(PLAYLISTS_COPY);
  const { choices } = useMyTeam();
  const sharerOptions = useMemo(() => sharerFilterOptions(feedItems), [feedItems]);

  // The crest of the league team the player plays for in the club a playlist
  // came through ("Your team"), else their one team when every club agrees.
  const clubTeams = useMemo(() => {
    const byId = new Map<string, LeagueTeam>();
    for (const o of myOrgs) {
      if (o.isPersonal) continue;
      const team = choiceFor(choices, o.orgId)?.team;
      if (team) byId.set(team.id, team);
    }
    return [...byId.values()];
  }, [myOrgs, choices]);
  const onlyTeam = clubTeams.length === 1 ? clubTeams[0] : null;
  const crestFor = useCallback(
    (p: FeedPlaylist): LeagueTeam | null => {
      for (const id of p.teamIds ?? []) {
        const orgId = teamMap.get(id)?.orgId;
        const team = orgId ? choiceFor(choices, orgId)?.team : null;
        if (team) return team;
      }
      return onlyTeam;
    },
    [teamMap, choices, onlyTeam],
  );
  const multiGame = useMemo(() => isMultiGame(watchItems), [watchItems]);

  function openShare(pl: Playlist) {
    setShareTeamIds(new Set(pl.teamIds ?? []));
    setShareUserIds(new Set(pl.userIds ?? []));
    setShareTarget(pl);
  }

  async function handleShare(teamIds: string[], userIds: string[]) {
    const target = shareTarget;
    if (!target) return;
    setSharing(true);
    try {
      await shareTo(target, teamIds, userIds);
    } catch (e) {
      toast.error(t.shareFailed, { description: (e as Error).message });
      return;
    } finally {
      setSharing(false);
    }
    setShareTarget(null);
  }

  const toggleIn = (set: (fn: (prev: Set<string>) => Set<string>) => void) => (id: string) =>
    set((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const isCoachOrAdmin = userRole === "coach" || userRole === "admin";
  const showDashboard = isCoachOrAdmin && coachTab === "by-me";
  // Matches the navigation's label for this page (shared/lib/app-nav.ts).
  const title =
    !isPlayerOnly && (activeOrgRole === "coach" || activeOrgRole === "admin") ? t.titleShared : t.title;

  if (loading) {
    return (
      <Page width="medium">
        <Toolbar title={selectedId ? "" : title} inline={!!selectedId} />
        <PageContent>
          <div className="flex h-64 items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        </PageContent>
      </Page>
    );
  }

  // This page can't upload (no footage on the web); the desktop app can.
  const unshipped = shareTarget?.items.filter((i) => isClipItem(i) && !i.r2Url).length ?? 0;
  const hasRecipients = (shareTarget?.teamIds?.length ?? 0) > 0 || (shareTarget?.userIds?.length ?? 0) > 0;
  const shareDialog = (
    <Dialog open={shareTarget !== null} onOpenChange={(open) => !open && !sharing && setShareTarget(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.shareTitle}</DialogTitle>
          <DialogDescription>{t.shareBody(shareTarget?.name ?? "")}</DialogDescription>
        </DialogHeader>
        <ShareRecipients
          teams={allOrgTeams}
          members={[...memberMap.values()].filter((m) => m.id !== currentUserId)}
          teamIds={shareTeamIds}
          userIds={shareUserIds}
          onToggleTeam={toggleIn(setShareTeamIds)}
          onToggleUser={toggleIn(setShareUserIds)}
        />
        {unshipped > 0 && (
          <Callout tone="warning" icon={<AlertTriangle />}>
            {t.unshipped(unshipped)}
          </Callout>
        )}
        <DialogFooter>
          {hasRecipients && (
            <Button variant="ghost" className="text-destructive sm:mr-auto" disabled={sharing} onClick={() => handleShare([], [])}>
              {t.stopSharing}
            </Button>
          )}
          <Button variant="ghost" disabled={sharing} onClick={() => setShareTarget(null)}>
            {t.cancel}
          </Button>
          <Button disabled={sharing} onClick={() => handleShare([...shareTeamIds], [...shareUserIds])}>
            {sharing && <Loader2 className="animate-spin" />}
            {t.done}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  // ---------------------------------------------------------------- watch
  if (selected) {
    const sharer = selected.sharedBy
      ? memberMap.get(selected.sharedBy)
      : selected.createdBy
        ? memberMap.get(selected.createdBy)
        : undefined;
    const own = !!currentUserId && selected.createdBy === currentUserId;
    // Named after where it goes: a coach returns to the view they came from
    // (coachTab survives the ?p= round trip).
    const backLabel = !isCoachOrAdmin ? t.title : coachTab === "by-me" ? t.sharedByMe : t.sharedWithMe;
    return (
      <Page width="full">
        <Toolbar
          inline
          title={selected.name}
          subtitle={[
            own ? t.yourPlaylist : t.from(sharer?.fullName ?? sharer?.email ?? t.yourCoach),
            t.clipCount(selectedProgress.total),
          ].join(" · ")}
          leading={<BackButton href="/my-playlists" label={backLabel} />}
        />
        <WatchView
          key={selected.id}
          title={selected.name}
          items={watchItems}
          matchTitleFor={(id) => (multiGame ? matchLookup.get(id)?.title : undefined)}
          isWatched={(m, e) => isClipWatched(selected.id, m, e)}
          onWatched={(m, e) => recordWatched(selected.id, m, e)}
          progress={selectedProgress}
          startKey={startKey}
          autoplay={autoplay}
          onAutoplayStarted={consumeAutoplay}
          canScrub={canScrubPlaylist({ userId: currentUserId, myOrgs }, selected)}
          emptyText={
            own ? t.emptyOwn : isCoachOrAdmin ? t.emptyStaff : t.emptyPlayer
          }
        />
      </Page>
    );
  }

  // ---------------------------------------------------------------- lists
  const filterButtons = !showDashboard && (sharerOptions.length > 0 || sourceOptions.length > 1) && (
    <>
      {sharerOptions.length > 0 && (
        <PopUpButton
          aria-label={t.fromFilter}
          align="end"
          size="sm"
          value={feedFilters.sharer}
          onValueChange={(sharer) => setFeedFilters((f) => ({ ...f, sharer }))}
          options={[
            { value: "all", label: t.fromEveryone },
            ...sharerOptions.filter((o) => o.value !== "all").map((o) => ({ value: o.value, label: t.from(o.label) })),
          ]}
        />
      )}
      {sourceOptions.length > 1 && (
        <PopUpButton
          aria-label={t.teamFilter}
          align="end"
          size="sm"
          value={feedFilters.source}
          onValueChange={(source) => setFeedFilters((f) => ({ ...f, source }))}
          options={sourceOptions}
        />
      )}
    </>
  );

  return (
    <Page width="medium">
      <Toolbar
        title={title}
        principal={
          isCoachOrAdmin ? (
            <SegmentedControl
              aria-label={t.titleShared}
              value={coachTab}
              onValueChange={setCoachTab}
              options={[
                { value: "by-me", label: t.sharedByMe },
                { value: "with-me", label: t.sharedWithMe },
              ]}
            />
          ) : undefined
        }
        search={
          showDashboard ? (
            <SearchField
              placeholder={t.searchPlaylists}
              aria-label={t.searchPlaylists}
              value={dashboardQuery}
              onChange={(e) => setDashboardQuery(e.target.value)}
            />
          ) : feedItems.length > 0 ? (
            <SearchField
              placeholder={t.searchPlaylists}
              aria-label={t.searchPlaylists}
              value={feedFilters.query}
              onChange={(e) => setFeedFilters((f) => ({ ...f, query: e.target.value }))}
            />
          ) : undefined
        }
        actions={filterButtons ? <div className="hidden items-center gap-2 lg:flex">{filterButtons}</div> : undefined}
      />
      <PageContent>
        {showDashboard ? (
          <>
            <AdminSetupCard className="mb-4" />
            <SharedByMe
              shared={sharedOutPlaylists}
              memberMap={memberMap}
              teamMap={teamMap}
              currentUserId={currentUserId}
              query={dashboardQuery}
              onClearQuery={() => setDashboardQuery("")}
              onOpenPlaylist={openPlaylist}
              onManageShare={openShare}
            />
          </>
        ) : (
          <PlaylistFeed
            playlists={feedItems}
            filters={feedFilters}
            onWatchChange={(watch) => setFeedFilters((f) => ({ ...f, watch }))}
            onClearFilters={() => setFeedFilters(EMPTY_FEED_FILTERS)}
            onOpen={openPlaylist}
            onResume={resumePlaylist}
            // One note at a time above the feed: the welcome until it's put away, then the app.
            welcome={profile?.welcomeDismissedAt == null ? <WelcomeCard /> : <GetTheAppBanner />}
            emptyBody={isCoachOrAdmin ? t.emptyBodyStaff : undefined}
            emptyPicture={onlyTeam ? <TeamCrest team={onlyTeam} size={72} /> : undefined}
            crestFor={crestFor}
            filterControls={filterButtons || undefined}
          />
        )}
      </PageContent>
      {shareDialog}
    </Page>
  );
}
