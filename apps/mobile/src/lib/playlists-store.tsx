/**
 * Shared data layer for the feed and watch screens — the mobile port of the
 * web my-playlists page's load effect (apps/web .../my-playlists/page.tsx).
 * Lives in a context so opening a playlist doesn't refetch everything.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import type {
  Playlist,
  PlayByPlayEvent,
  StoredMatch,
} from "@scoutable/shared/types/match";
import type { OrgTeam, UserProfile } from "@scoutable/shared/types/org";
import {
  getMyDirectPlaylists,
  getMySharedPlaylists,
  getMyTeamPlaylists,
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
import {
  listMyClipViews,
  listMyCustomClipViews,
  markClipWatched,
  markCustomClipWatched,
  watchedState,
} from "@scoutable/shared/lib/clip-views-db";
import { listCustomClipsByIds } from "@scoutable/shared/lib/custom-clips-db";
import type { CustomClip } from "@scoutable/shared/lib/custom-clip";
import { recordOnce, watchViewKey, type VideoWatchItem } from "@scoutable/shared/lib/watch-queue";
import {
  playableClips,
  toFeedPlaylists,
  type FeedPlaylist,
} from "@scoutable/shared/lib/playlist-feed";
import { getOrgContextForOrg } from "@scoutable/shared/lib/profile-db";
import { supabase } from "./supabase";
import { useAuth } from "./auth-context";
import { trackEvent } from "./analytics";

export { playableClips };

interface PlaylistsData {
  loading: boolean;
  allPlaylists: Playlist[];
  /**
   * The ONE feed view-model (shared toFeedPlaylists) — consumed by the feed
   * screen AND the tab/app-icon badges so their counts can't drift.
   */
  feedItems: FeedPlaylist[];
  directPlaylistIds: Set<string>;
  matchLookup: Map<string, StoredMatch>;
  /** The coach's own clips in the loaded playlists, by id (custom_clips; RLS lets a recipient read them). */
  customById: ReadonlyMap<string, CustomClip>;
  teamMap: Map<string, OrgTeam>;
  memberMap: Map<string, UserProfile>;
  /**
   * Per-club memberships with RAW team names (teamMap values get club
   * prefixes in the aggregated multi-club feed) — for the profile screen's
   * read-only membership list.
   */
  clubTeams: Array<{ orgId: string; orgName: string; teamNames: string[] }>;
  clipViews: Set<string>;
  /** Newest watch per playlist — orders "In progress" as continue-watching. */
  lastWatched: Map<string, string>;
  /**
   * The space the loaded playlists belong to (null for the aggregated
   * feed): the watch screen waits on it after switching spaces for a link.
   */
  loadedOrgId: string | null;
  refresh: () => Promise<void>;
  /**
   * Fire-and-forget watched write with in-memory dedup (mirrors web's
   * recordWatched): updates clipViews + lastWatched locally so the feed
   * reorders without a refetch.
   */
  recordWatched: (playlistId: string, item: VideoWatchItem) => void;
}

const PlaylistsContext = createContext<PlaylistsData | null>(null);

export function PlaylistsProvider({ children }: { children: React.ReactNode }) {
  const { user, activeOrgId, activeOrgRole, isPlayerOnly, myOrgs, profileLoading } = useAuth();
  const isCoachOrAdmin = activeOrgRole === "coach" || activeOrgRole === "admin";
  // Player-only users always see the aggregated cross-club feed — their film
  // lives here regardless of which space happens to be "active".
  const aggregated = isPlayerOnly;
  const clubOrgs = useMemo(() => myOrgs.filter((o) => !o.isPersonal), [myOrgs]);
  // Stable key so the load effect doesn't refire on referentially-new arrays.
  const clubOrgIdsKey = clubOrgs.map((o) => o.orgId).sort().join(",");
  const userId = user?.id ?? null;
  const [loading, setLoading] = useState(true);
  const [teamPlaylists, setTeamPlaylists] = useState<Playlist[]>([]);
  const [directPlaylists, setDirectPlaylists] = useState<Playlist[]>([]);
  const [sharedOutPlaylists, setSharedOutPlaylists] = useState<Playlist[]>([]);
  const [matches, setMatches] = useState<StoredMatch[]>([]);
  const [customById, setCustomById] = useState<ReadonlyMap<string, CustomClip>>(new Map());
  const [teamMap, setTeamMap] = useState<Map<string, OrgTeam>>(new Map());
  const [memberMap, setMemberMap] = useState<Map<string, UserProfile>>(new Map());
  const [clubTeams, setClubTeams] = useState<PlaylistsData["clubTeams"]>([]);
  const [clipViews, setClipViews] = useState<Set<string>>(new Set());
  const [lastWatched, setLastWatched] = useState<Map<string, string>>(new Map());
  const [loadedOrgId, setLoadedOrgId] = useState<string | null>(null);

  // Every watch recorded (or loaded) this session, claimed synchronously:
  // timeUpdate ticks past the watched point arrive faster than state
  // settles, and each would otherwise count and send the watch again.
  // Starts over for a different account on the same device.
  const recordedRef = useRef<Set<string>>(new Set());
  const recordedForRef = useRef<string | null>(null);
  // The space the newest load is for. A load for a space since left stops
  // writing: a push tap refetches the open space, the watch screen then
  // switches to the playlist's, and the first could land last and put the
  // old space's playlists back.
  const loadingForRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!aggregated && !activeOrgId) return;
    const scope = aggregated ? null : activeOrgId;
    loadingForRef.current = scope;
    const stale = () => loadingForRef.current !== scope;
    const orgIds = aggregated ? clubOrgs.map((o) => o.orgId) : [activeOrgId!];
    const [shells, orgCtxRaw] = await Promise.all([
      // Light shells only — events arrive below, scoped to the matches the
      // loaded playlists actually reference. Full listMatches pulled every
      // accessible match's complete play-by-play (~500 events/game).
      // Aggregated mode loads unscoped: RLS already grants read on matches
      // referenced by shared playlists, whichever club shared them.
      listMatchesLight(supabase, aggregated ? undefined : activeOrgId!).catch(
        () => [] as StoredMatch[],
      ),
      Promise.all(orgIds.map((id) => getOrgContextForOrg(supabase, id).catch(() => null))),
    ]);
    if (stale()) return;
    const multiClub = aggregated && clubOrgs.length > 1;
    // Zip org names before filtering nulls so a club whose context failed to
    // load doesn't shift the org↔teams pairing.
    const teamMapEntries = orgCtxRaw.map((c, i) =>
      c ? { orgName: aggregated ? clubOrgs[i]?.orgName : undefined, teams: c.myTeams } : null,
    );
    const orgCtxs = orgCtxRaw.filter((c): c is NonNullable<(typeof orgCtxRaw)[number]> => c !== null);
    setTeamMap(buildAggregatedTeamMap(teamMapEntries, multiClub));
    setMemberMap(new Map(orgCtxs.flatMap((c) => c.orgMembers.map((m) => [m.id, m] as const))));
    setClubTeams(
      aggregated
        ? orgCtxRaw.flatMap((c, i) =>
            c && clubOrgs[i]
              ? [
                  {
                    orgId: clubOrgs[i].orgId,
                    orgName: clubOrgs[i].orgName,
                    teamNames: c.myTeams.map((t) => t.name),
                  },
                ]
              : [],
          )
        : [],
    );
    const activeTeamIds = orgCtxs.flatMap((c) => c.myTeams.map((t) => t.id));
    const [pls, directPls, sharedOut] = await Promise.all([
      getMyTeamPlaylists(supabase, activeTeamIds).catch(() => [] as Playlist[]),
      // Aggregated mode drops the scoping for direct shares — every
      // person-to-person share RLS permits shows; otherwise the active
      // space's, by the playlist's org (not its legacy team_id).
      getMyDirectPlaylists(
        supabase,
        aggregated || !activeOrgId ? undefined : { orgId: activeOrgId, teamIds: activeTeamIds },
      ).catch(
        () => [] as Playlist[],
      ),
      // Coaches only: their own shared-out playlists, so the watch screen can
      // open a playlist that was shared direct-to-players (it never appears
      // in the team/direct feeds above).
      isCoachOrAdmin
        ? getMySharedPlaylists(supabase, aggregated ? undefined : activeOrgId ?? undefined).catch(() => [] as Playlist[])
        : Promise.resolve([] as Playlist[]),
    ]);
    if (stale()) return;
    // Events only for matches the loaded playlists can play, merged into the
    // shells and published in ONE setMatches — the watch screen drops clips
    // whose event lookup misses, so light-shells-first would flash every
    // playlist empty. On refresh the old populated lookup stays live until
    // this replacement lands.
    // The plays they stand on are named, so a game's cached play-by-play read
    // before a newer share from it is read again instead of dropping clips.
    const loaded = [...pls, ...directPls, ...sharedOut];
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
    if (stale()) return;
    setMatches(mergeEventsIntoMatches(shells, eventsByMatch));
    setCustomById(new Map(customClips.map((c) => [c.id, c])));
    setTeamPlaylists(pls);
    setDirectPlaylists(directPls);
    setSharedOutPlaylists(sharedOut);
    setLoadedOrgId(scope);

    // Watch history drives the feed's NEW badges and progress bars.
    // A play's marks and a custom clip's (custom_clip_views) as one set of keys.
    const [views, customViews] = await Promise.all([
      listMyClipViews(supabase).catch(() => []),
      listMyCustomClipViews(supabase).catch(() => []),
    ]);
    if (stale()) return;
    const watched = watchedState(views, customViews);
    if (recordedForRef.current !== userId) {
      recordedForRef.current = userId;
      recordedRef.current = new Set();
    }
    for (const key of watched.keys) recordedRef.current.add(key);
    setClipViews(new Set(watched.keys));
    setLastWatched(watched.lastWatched);
    // clubOrgIdsKey stands in for clubOrgs (referentially unstable), and the
    // aggregated path ignores activeOrgId on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aggregated, activeOrgId, clubOrgIdsKey, isCoachOrAdmin, userId]);

  useEffect(() => {
    // Auth still settling → stay in loading rather than flashing the
    // "No playlists yet" empty state. Coach/scoped mode additionally waits
    // for an active org; the aggregated feed has no active-space concept.
    if (profileLoading) return;
    if (!aggregated && !activeOrgId) return;
    let cancelled = false;
    setLoading(true);
    load().finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [aggregated, activeOrgId, profileLoading, load]);

  // A playlist can arrive via both a team share and a direct share — dedup,
  // direct wins (it carries sharedBy). A coach's own shared-out playlists
  // merge last so the watch screen can resolve them; the feed filters them
  // out (they belong on the dashboard tab).
  const allPlaylists = useMemo(() => {
    const byId = new Map<string, Playlist>();
    for (const p of [...directPlaylists, ...teamPlaylists, ...sharedOutPlaylists]) {
      if (!byId.has(p.id)) byId.set(p.id, p);
    }
    return [...byId.values()];
  }, [directPlaylists, teamPlaylists, sharedOutPlaylists]);

  const directPlaylistIds = useMemo(
    () => new Set(directPlaylists.map((p) => p.id)),
    [directPlaylists]
  );

  const feedItems = useMemo(
    () =>
      toFeedPlaylists(allPlaylists, {
        userId: user?.id,
        clipViews,
        lastWatched,
        memberMap,
        teamMap,
        directPlaylistIds,
        customById,
      }),
    [allPlaylists, user?.id, clipViews, lastWatched, memberMap, teamMap, directPlaylistIds, customById]
  );

  // Foreground refresh (throttled like auth-context's): the tab/app-icon
  // badges are derived from this store, and without a refetch they'd show
  // whatever was true when the app was backgrounded.
  const lastLoadedAtRef = useRef(0);
  useEffect(() => {
    lastLoadedAtRef.current = Date.now();
  }, [loading]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      if (Date.now() - lastLoadedAtRef.current < 30_000) return;
      lastLoadedAtRef.current = Date.now();
      load().catch(() => {});
    });
    return () => sub.remove();
  }, [load]);

  const matchLookup = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  const recordWatched = useCallback((playlistId: string, item: VideoWatchItem) => {
    const key = watchViewKey(playlistId, item);
    if (!recordOnce(recordedRef.current, key)) return;
    trackEvent("clip_watched", { playlist_id: playlistId });
    setClipViews((prev) => new Set(prev).add(key));
    setLastWatched((prev) => {
      const next = new Map(prev);
      next.set(playlistId, new Date().toISOString());
      return next;
    });
    // Fire-and-forget; errors swallowed like web.
    // A coach's own clip is marked in custom_clip_views.
    if (item.kind === "clip") markClipWatched(supabase, playlistId, item.matchId, item.event.eventId).catch(() => {});
    else markCustomClipWatched(supabase, playlistId, item.clip.id).catch(() => {});
  }, []);

  const value: PlaylistsData = {
    loading,
    allPlaylists,
    feedItems,
    directPlaylistIds,
    matchLookup,
    customById,
    teamMap,
    memberMap,
    clubTeams,
    clipViews,
    lastWatched,
    loadedOrgId,
    refresh: load,
    recordWatched,
  };

  return <PlaylistsContext.Provider value={value}>{children}</PlaylistsContext.Provider>;
}

export function usePlaylists(): PlaylistsData {
  const ctx = useContext(PlaylistsContext);
  if (!ctx) throw new Error("usePlaylists must be used inside PlaylistsProvider");
  return ctx;
}
