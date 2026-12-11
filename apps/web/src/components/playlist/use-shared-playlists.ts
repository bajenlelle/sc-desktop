"use client";

/**
 * The data behind /my-playlists: every playlist shared with the user (and,
 * for coaches, every one they share), the games their clips come from, the
 * user's watch history, and which playlist is open (?p=). The page renders
 * the feed, the dashboard and the watch view from this.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { currentUserId as sessionUserId } from "@scoutable/shared/lib/current-user";
import {
  getMyTeamPlaylists,
  getMyDirectPlaylists,
  getMySharedPlaylists,
  getPlaylistOrgId,
  setPlaylistTeams,
  setPlaylistUsers,
  type SharedPlaylist,
} from "@scoutable/shared/lib/playlists-db";
import { listMatchesLight, listEventsForMatches } from "@scoutable/shared/lib/matches-db";
import {
  buildAggregatedTeamMap,
  collectReferencedCustomClips,
  collectReferencedPlays,
  collectReferencedCustomGames,
  customClipKeyPlays,
  holdsPlays,
  mergePlays,
  mergeEventsIntoMatches,
} from "@scoutable/shared/lib/playlist-matches";
import { listCustomClipsByIds } from "@scoutable/shared/lib/custom-clips-db";
import type { CustomClip } from "@scoutable/shared/lib/custom-clip";
import { toFeedPlaylists, type FeedPlaylist } from "@scoutable/shared/lib/playlist-feed";
import { spaceForPlaylist } from "@scoutable/shared/lib/orgs";
import {
  buildWatchItems,
  firstUnwatchedKey,
  recordOnce,
  watchProgress,
  watchViewKey,
  type VideoWatchItem,
} from "@scoutable/shared/lib/watch-queue";
import { getOrgContext, getOrgContextForOrg } from "@/lib/profile-db";
import { useAuth } from "@/components/auth-context";
import type { SourceOption } from "@/components/playlist/PlaylistFeed";
import {
  listMyClipViews,
  listMyCustomClipViews,
  markClipWatched,
  markCustomClipWatched,
  watchedState,
} from "@/lib/clip-views-db";
import { trackEvent } from "@/lib/analytics";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";
import type { Playlist, PlayByPlayEvent, StoredMatch } from "@scoutable/shared/types/match";
import type { OrgTeam, UserProfile } from "@scoutable/shared/types/org";

export function useSharedPlaylists() {
  const { activeOrgId, activeOrgIsPersonal, isPlayerOnly, myOrgs, profile, profileLoading, setActiveOrg } = useAuth();
  const declaredRole = profile?.declaredRole ?? null;
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useCopy(PLAYLISTS_COPY);

  // Which playlist is open lives in the URL rather than component state, so
  // a phone's back gesture returns to the feed instead of leaving the page,
  // and a refresh or shared link reopens the same playlist.
  const selectedId = searchParams.get("p");

  const clubOrgs = useMemo(() => myOrgs.filter((o) => !o.isPersonal), [myOrgs]);
  // Stable key so the load effect doesn't refire on referentially-new arrays.
  const clubOrgIdsKey = clubOrgs.map((o) => o.orgId).sort().join(",");

  useEffect(() => {
    if (profileLoading) return;
    // Player-only users always see the aggregated feed — their film lives
    // here regardless of which space happens to be "active".
    if (isPlayerOnly) return;
    // A personal-only user has nothing to watch here: a player goes to their
    // own league games, anyone else to the get-started page (the desktop app
    // is their product), never the profile.
    if (activeOrgIsPersonal) router.replace(declaredRole === "player" ? "/my-games" : "/get-started");
  }, [activeOrgIsPersonal, declaredRole, isPlayerOnly, profileLoading, router]);

  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [directPlaylists, setDirectPlaylists] = useState<Playlist[]>([]);
  const [sharedOutPlaylists, setSharedOutPlaylists] = useState<SharedPlaylist[]>([]);
  const [matches, setMatches] = useState<StoredMatch[]>([]);
  // The coach's own clips in the loaded playlists, by id (custom_clips; RLS lets a recipient read them).
  const [customById, setCustomById] = useState<ReadonlyMap<string, CustomClip>>(new Map());
  const [loading, setLoading] = useState(true);
  const [clipViews, setClipViews] = useState<Set<string>>(new Set());
  // Newest watch per playlist — orders "In progress" as continue-watching.
  const [lastWatched, setLastWatched] = useState<Map<string, string>>(new Map());
  const [teamMap, setTeamMap] = useState<Map<string, OrgTeam>>(new Map());
  const [memberMap, setMemberMap] = useState<Map<string, UserProfile>>(new Map());
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [allOrgTeams, setAllOrgTeams] = useState<OrgTeam[]>([]);

  // Every playlist the user can open, deduped — a playlist can arrive via both
  // a team share and a direct share.
  const allPlaylists = useMemo(() => {
    const byId = new Map<string, Playlist>();
    for (const p of [...directPlaylists, ...playlists, ...sharedOutPlaylists]) {
      if (!byId.has(p.id)) byId.set(p.id, p);
    }
    return [...byId.values()];
  }, [playlists, directPlaylists, sharedOutPlaylists]);

  const selected = useMemo(
    () => allPlaylists.find((p) => p.id === selectedId) ?? null,
    [allPlaylists, selectedId],
  );

  /** The playlist opened with Resume, until its watch view has started playing it. */
  const [autoplayId, setAutoplayId] = useState<string | null>(null);

  const openPlaylist = useCallback((id: string, opts?: { resumed?: boolean }) => {
    trackEvent("playlist_opened", { playlist_id: id, resumed: opts?.resumed ?? false });
    setAutoplayId(opts?.resumed ? id : null);
    router.push(`/my-playlists?p=${id}`);
  }, [router]);

  /** Opens a playlist and starts from the first clip the player hasn't watched. */
  const resumePlaylist = useCallback((id: string) => openPlaylist(id, { resumed: true }), [openPlaylist]);

  const consumeAutoplay = useCallback(() => setAutoplayId(null), []);

  // Clips already recorded as watched, for recordWatched's once-only check:
  // a ref, so two calls in one batch can't both pass it.
  const recordedRef = useRef<Set<string>>(new Set());

  // Load playlists + matches + org context. Two modes:
  // - Coach/admin (and legacy): scoped to the active org's teams.
  // - Player-only: aggregated across ALL club orgs — no active-space concept.
  //   Matches load unscoped (RLS already grants read on matches referenced by
  //   shared playlists) and team/member context merges every club org, so
  //   badges and sharer names resolve regardless of which club shared.
  useEffect(() => {
    if (profileLoading) return;
    const supabase = createClient();
    const aggregated = isPlayerOnly;
    Promise.all([
      sessionUserId(supabase),
      // Light shells only — events arrive below, scoped to the matches the
      // loaded playlists actually reference. Full listMatches pulled every
      // accessible match's complete play-by-play (~500 events/game).
      listMatchesLight(supabase, aggregated ? undefined : (activeOrgId ?? undefined)).catch(() => [] as StoredMatch[]),
      // myOrgs is already resolved in the auth context and is identical for
      // every org, so pass it in — otherwise a player in N clubs refetches
      // get_my_orgs N times for the same answer.
      aggregated
        ? Promise.all(clubOrgs.map((o) => getOrgContextForOrg(o.orgId, { myOrgs }).catch(() => null)))
        : (activeOrgId ? getOrgContextForOrg(activeOrgId, { myOrgs }) : getOrgContext()).catch(() => null),
    ]).then(async ([uid, shells, orgCtxRaw]) => {
      setCurrentUserId(uid);
      const multiClub = aggregated && clubOrgs.length > 1;
      const rawCtxList = Array.isArray(orgCtxRaw) ? orgCtxRaw : [orgCtxRaw];
      // Zip org names before filtering nulls so a club whose context failed
      // to load doesn't shift the org↔teams pairing.
      const teamMapEntries = rawCtxList.map((c, i) =>
        c ? { orgName: aggregated ? clubOrgs[i]?.orgName : undefined, teams: c.myTeams } : null,
      );
      const orgCtxs = rawCtxList.filter((c): c is NonNullable<typeof c> => c !== null);
      const orgCtx = orgCtxs[0] ?? null;
      if (orgCtx) {
        setUserRole(orgCtx.profile?.role ?? null);
        setAllOrgTeams(orgCtxs.flatMap((c) => c.allOrgTeams));
        setTeamMap(buildAggregatedTeamMap(teamMapEntries, multiClub));
        setMemberMap(new Map(orgCtxs.flatMap((c) => c.orgMembers.map((m) => [m.id, m] as const))));
      }
      const activeTeamIds = orgCtxs.flatMap((c) => c.myTeams.map((t) => t.id));
      const [pls, directPls, sharedOutPls] = await Promise.all([
        getMyTeamPlaylists(supabase, activeTeamIds).catch(() => [] as Playlist[]),
        // Aggregated mode drops the scoping for direct shares — every
        // person-to-person share RLS permits shows; otherwise the active
        // space's, by the playlist's org (not its legacy team_id).
        getMyDirectPlaylists(
          supabase,
          aggregated || !activeOrgId ? undefined : { orgId: activeOrgId, teamIds: activeTeamIds },
        ).catch(() => [] as Playlist[]),
        // Owner-based (not direct-shares-only): a coach's team-only-shared
        // playlists must resolve here too, or ?p= deep links go blank.
        getMySharedPlaylists(supabase, aggregated ? undefined : activeOrgId ?? undefined).catch(() => [] as SharedPlaylist[]),
      ]);
      // Events only for matches the loaded playlists can play, merged into
      // the shells and published in ONE setMatches — clip rows silently drop
      // when their event lookup misses, so light-shells-first would flash
      // every playlist empty (and break ?p= deep links mid-load).
      // Named plays: a cached game read before a newer share is read again.
      const loaded = [...pls, ...directPls, ...sharedOutPls];
      const plays = collectReferencedPlays(loaded);
      // The coach's own clips are read with the plays and published with them, so a
      // playlist's count never jumps when they land.
      const [eventsByMatch, customClips] = await Promise.all([
        listEventsForMatches(supabase, [...new Set([...plays.keys(), ...collectReferencedCustomGames(loaded)])], { required: plays }).catch(
          () => ({}) as Record<string, PlayByPlayEvent[]>,
        ),
        listCustomClipsByIds(supabase, collectReferencedCustomClips(loaded)).catch(() => [] as CustomClip[]),
      ]);
      // The plays the coach's own clips are named by ("Trea i") come with their games; a game read before
      // one of them was saved is read again, once.
      const keyPlays = customClipKeyPlays(customClips);
      if (!holdsPlays(eventsByMatch, keyPlays)) {
        Object.assign(
          eventsByMatch,
          await listEventsForMatches(supabase, [...keyPlays.keys()], { required: mergePlays(plays, keyPlays) }).catch(() => ({})),
        );
      }
      setMatches(mergeEventsIntoMatches(shells, eventsByMatch));
      setCustomById(new Map(customClips.map((c) => [c.id, c])));
      setPlaylists(pls);
      setDirectPlaylists(directPls);
      setSharedOutPlaylists(sharedOutPls);
      // Watch history drives the feed's NEW badges and progress bars.
      // A play's marks and a custom clip's (custom_clip_views) as one set of keys.
      const [views, customViews] = await Promise.all([
        listMyClipViews().catch(() => []),
        listMyCustomClipViews().catch(() => []),
      ]);
      const watched = watchedState(views, customViews);
      for (const key of watched.keys) recordedRef.current.add(key);
      setClipViews(new Set(watched.keys));
      setLastWatched(watched.lastWatched);
    }).finally(() => {
      setLoading(false);
    });
    // clubOrgIdsKey stands in for clubOrgs (referentially unstable), and the
    // aggregated path ignores activeOrgId on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrgId, isPlayerOnly, clubOrgIdsKey, profileLoading]);

  // A link (the share email's ?p=) can name a playlist from another club
  // than the open one: a staff member's feed holds only the open space.
  // Once per link, switch to the playlist's club; the load above reruns on
  // activeOrgId and the watch view opens.
  const resolvedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (loading || !selectedId || selected || resolvedForRef.current === selectedId) return;
    resolvedForRef.current = selectedId;
    getPlaylistOrgId(createClient(), selectedId)
      .then((orgId) => {
        const target = spaceForPlaylist(orgId, { activeOrgId, myOrgs, playerOnly: isPlayerOnly });
        if (!target) return;
        setLoading(true);
        setActiveOrg(target);
      })
      .catch(() => {});
  }, [loading, selectedId, selected, activeOrgId, myOrgs, isPlayerOnly, setActiveOrg]);

  const matchLookup = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  /**
   * Event lookup by `matchId:eventId`, built once per matches change.
   * Resolving a clip through `match.events.find(...)` scanned a full
   * play-by-play array (~500 events per game) for every clip in the playlist.
   */
  const eventByKey = useMemo(() => {
    const map = new Map<string, PlayByPlayEvent>();
    for (const m of matches) {
      for (const e of m.events) map.set(`${m.id}:${e.eventId}`, e);
    }
    return map;
  }, [matches]);

  /**
   * What "Shared with me" actually means: playlists OTHERS sent.
   *
   * getMyTeamPlaylists returns everything shared to a team the user belongs
   * to, regardless of who owns it — so a coach who shares their own playlist
   * to their own team saw it listed here, under a tab that says otherwise.
   * Their outbound playlists belong on the "Shared by me" dashboard.
   *
   * allPlaylists stays unfiltered on purpose: selection and ?p= deep links
   * must still resolve a coach's own playlist when they open it from that
   * dashboard. This only narrows what the feed's filters offer.
   */
  const receivedTeamPlaylists = useMemo(
    () => playlists.filter((pl) => !currentUserId || pl.createdBy !== currentUserId),
    [playlists, currentUserId],
  );
  const receivedDirectPlaylists = useMemo(
    () => directPlaylists.filter((pl) => !currentUserId || pl.createdBy !== currentUserId),
    [directPlaylists, currentUserId],
  );

  /**
   * Updates who a playlist is shared with, and this page's copy of it: the
   * dashboard derives its recipient rows from that state instead of
   * refetching.
   */
  const shareTo = useCallback(async (target: Playlist, teamIds: string[], userIds: string[]) => {
    const supabase = createClient();
    await Promise.all([
      setPlaylistTeams(supabase, target.id, teamIds),
      setPlaylistUsers(supabase, target.id, userIds),
    ]);
    trackEvent("playlist_shared", { team_count: teamIds.length, user_count: userIds.length });
    setPlaylists((prev) => prev.map((p) =>
      p.id === target.id ? { ...p, teamIds, teamId: teamIds[0], userIds } : p
    ));
    // SharedByMe now derives its recipient rows from this state instead of
    // refetching, so the optimistic entry has to carry teamShares/userShares
    // too — not just the id lists. Timestamps we don't have yet are null
    // (already the type's "unknown" value); existing ones are preserved.
    setSharedOutPlaylists((prev) => {
      if (userIds.length === 0) return prev.filter((p) => p.id !== target.id);
      const exists = prev.find((p) => p.id === target.id);
      const teamShares = teamIds.map(
        (teamId) => exists?.teamShares.find((t) => t.teamId === teamId) ?? { teamId, sharedAt: null },
      );
      const userShares = userIds.map(
        (userId) => exists?.userShares.find((u) => u.userId === userId) ?? { userId, sharedAt: null },
      );
      if (exists) {
        return prev.map((p) =>
          p.id === target.id ? { ...p, teamIds, userIds, teamShares, userShares } : p,
        );
      }
      return [...prev, { ...target, teamIds, userIds, teamShares, userShares }];
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Watch state
  // ---------------------------------------------------------------------------

  const isClipWatched = useCallback(
    (playlistId: string, item: VideoWatchItem) => clipViews.has(watchViewKey(playlistId, item)),
    [clipViews],
  );

  /**
   * Records a clip as watched once. Deduped against what we already know, so
   * repeated timeupdate ticks and rewatches cost nothing. A coach's own clip
   * is marked in custom_clip_views.
   */
  const recordWatched = useCallback((playlistId: string, item: VideoWatchItem) => {
    const key = watchViewKey(playlistId, item);
    if (!recordOnce(recordedRef.current, key)) return;
    setClipViews((prev) => new Set(prev).add(key));
    setLastWatched((prev) => new Map(prev).set(playlistId, new Date().toISOString()));
    trackEvent("clip_watched", { playlist_id: playlistId });
    if (item.kind === "clip") void markClipWatched(playlistId, item.matchId, item.event.eventId);
    else void markCustomClipWatched(playlistId, item.clip.id);
  }, []);

  // Cards for the landing feed, with per-playlist progress folded in.
  // Own playlists are excluded: "Shared with me" means what OTHERS sent —
  // a coach's outbound playlists live on the dashboard tab, and showing them
  // here labeled them with the coach's own name as sharer.
  const feedItems = useMemo<FeedPlaylist[]>(
    () =>
      toFeedPlaylists(allPlaylists, {
        userId: currentUserId,
        clipViews,
        lastWatched,
        memberMap,
        teamMap,
        directPlaylistIds: new Set(directPlaylists.map((p) => p.id)),
        customById,
      }),
    [allPlaylists, directPlaylists, clipViews, lastWatched, memberMap, currentUserId, teamMap, customById],
  );

  /**
   * Source filter options — the feed's way to narrow by team (or direct
   * shares). Only teams that actually have playlists appear.
   */
  const sourceOptions = useMemo<SourceOption[]>(() => {
    const opts: SourceOption[] = [{ value: "all", label: t.allTeams }];
    if (receivedDirectPlaylists.length > 0) {
      opts.push({ value: "direct", label: t.directShares });
    }
    for (const [teamId, team] of teamMap) {
      if (receivedTeamPlaylists.some((p) => (p.teamIds ?? []).includes(teamId))) {
        opts.push({ value: `team:${teamId}`, label: team.name });
      }
    }
    return opts;
  }, [receivedDirectPlaylists, receivedTeamPlaylists, teamMap, t]);

  /**
   * The open playlist as its watch view needs it: what can be watched, how
   * far through it the user is, and where Play and Resume start (the first
   * uploaded clip not yet watched).
   */
  const watchItems = useMemo(
    () => (selected ? buildWatchItems(selected, eventByKey, { byId: customById, gameFor: (id) => matchLookup.get(id) }) : []),
    [selected, eventByKey, customById, matchLookup],
  );
  const selectedProgress = useMemo(
    () => (selected ? watchProgress(selected, clipViews, customById) : { watched: 0, total: 0 }),
    [selected, clipViews, customById],
  );
  const startKey = useMemo(
    () => (selected ? firstUnwatchedKey(selected, clipViews, customById) : null),
    [selected, clipViews, customById],
  );

  return {
    loading,
    selectedId,
    selected,
    openPlaylist,
    resumePlaylist,
    autoplay: autoplayId !== null && autoplayId === selected?.id,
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
  };
}
