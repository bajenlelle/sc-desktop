import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { Screen } from "@/components/shell/Screen";
import { GlassBackButton } from "@/components/shell/GlassButton";
import { useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { drawingStep } from "@scoutable/shared/lib/clip-drawing";
import type { PlayByPlayEvent } from "@scoutable/shared/types/match";
import {
  buildWatchItems,
  canScrubPlaylist,
  clipKey,
  customFileLength,
  customWatchPeople,
  customWatchTitle,
  firstUnwatchedKey,
  isMyWatchItem,
  momentWords,
  playlistTint,
  watchFace,
  watchProgress,
  watchViewKey,
  type VideoWatchItem,
  type WatchItem,
} from "@scoutable/shared/lib/watch-queue";
import { lengthWords } from "@scoutable/shared/lib/clip-composer";
import { watchGameGroups } from "@scoutable/shared/lib/watch-groups";
import { spaceForPlaylist } from "@scoutable/shared/lib/orgs";
import { getPlaylistOrgId } from "@scoutable/shared/lib/playlists-db";
import { useAuth } from "@/lib/auth-context";
import { usePlaylists } from "@/lib/playlists-store";
import { supabase } from "@/lib/supabase";
import { useThemeColors } from "@/lib/theme-context";
import { useClipQueue } from "@/hooks/use-clip-queue";
import { ClipCaption } from "@/components/player/ClipCaption";
import { DrawingLayer } from "@/components/player/DrawingLayer";
import { PlayerStage } from "@/components/player/PlayerStage";
import { useStageFullscreen } from "@/components/player/use-stage-fullscreen";
import { CardStage } from "@/components/player/CardStage";
import { ActivePill, WatchClipRow, WatchCustomRow, WatchGroupHeader, WatchTextCardRow, useActivePill } from "@/components/WatchClipRow";
import { StoryBar, type StorySegment } from "@/components/watch/StoryBar";
import { CustomClipCard, PlayCard } from "@/components/watch/PlayCard";
import { NextPlaylistCard } from "@/components/watch/NextPlaylistCard";
import { ClipFrame } from "@/components/media/ClipFrame";
import { Icon } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { fetchPlayerPhotos, MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { personKey } from "@scoutable/shared/lib/events";
import { myPart } from "@scoutable/shared/lib/watch-story";
import { computeHero } from "@scoutable/shared/lib/playlist-feed";
import { useCopy, useLang } from "@/lib/i18n";
import { WATCH_COPY } from "@/lib/i18n/messages/watch";
import { relativeTimeLang } from "@/lib/format-lang";
import { usePlaylistOpener } from "@/lib/use-playlist-opener";
import { FinishedCard } from "@/components/watch/FinishedCard";
import { HighlightNudge } from "@/components/watch/HighlightNudge";
import { canShowNudge, clipsOfPlayer, NUDGE_MIN_CLIPS, nudgeDismissed, nudgeShown } from "@scoutable/shared/lib/highlight-nudge";
import { loadNudgeMemory, markNudgeShownThisSession, nudgeShownThisSession, updateNudgeMemory, useNudgeMemory } from "@/lib/highlight-nudge-store";
import { useMyLeaguePlayer } from "@/lib/use-my-league-player";
import { trackEvent } from "@/lib/analytics";
import { successHaptic } from "@/lib/haptics";
import { WatchHeader, type HeaderAction } from "@/components/watch/WatchHeader";
import { Button } from "@/components/ui/Button";
import { StatusScreen } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";

/** After a hand scroll, how long the list leaves the playing row where it is. */
const FOLLOW_PAUSE_MS = 6000;


/**
 * Watching a shared playlist (the web's watch-view.tsx at phone width): the
 * player under the app's own title bar, and the clip list scrolling beneath it.
 * The playing row says what's playing (it carries the highlight, and the
 * coach's note shows in full in its row): a block between player and list
 * would change height from clip to clip, or vanish for a text card, and move
 * the list under the reader's finger. Full screen turns the phone to
 * landscape.
 */
export default function WatchScreen() {
  const { id, resume } = useLocalSearchParams<{ id: string; resume?: string }>();
  const { activeOrgId, activeOrgRole, user, myOrgs, isPlayerOnly, setActiveOrg } = useAuth();
  const isCoachOrAdmin = activeOrgRole === "coach" || activeOrgRole === "admin";
  const { allPlaylists, feedItems, loading, loadedOrgId, matchLookup, customById, clipViews, recordWatched, refresh } = usePlaylists();
  const colors = useThemeColors();
  const w = useCopy(WATCH_COPY);
  const lang = useLang();
  const reduceMotion = useReducedMotion();
  const fullscreen = useStageFullscreen();
  const { resumePlaylist } = usePlaylistOpener();
  const [scrubbing, setScrubbing] = useState(false);

  const playlist = useMemo(() => allPlaylists.find((p) => p.id === id) ?? null, [allPlaylists, id]);
  // Players get a read-only progress line: dragging to the end would count a clip as watched.
  const canScrub = !!playlist && canScrubPlaylist({ userId: user?.id, myOrgs }, playlist);

  // A push tap or a link can name a playlist the mounted store doesn't
  // hold: one shared in another club than the open one (a staff member's
  // feed holds only the open space), or a share newer than the snapshot.
  // Once, before declaring it unavailable: switch to its club, else refetch.
  const resolvedRef = useRef(false);
  const [resolving, setResolving] = useState(false);
  const [spaceTarget, setSpaceTarget] = useState<string | null>(null);
  useEffect(() => {
    if (playlist || loading || resolvedRef.current || !id) return;
    resolvedRef.current = true;
    setResolving(true);
    getPlaylistOrgId(supabase, id)
      .then((orgId) => {
        const target = spaceForPlaylist(orgId, { activeOrgId, myOrgs, playerOnly: isPlayerOnly });
        if (!target) return refresh();
        setSpaceTarget(target);
        setActiveOrg(target);
      })
      .catch(() => {})
      .finally(() => setResolving(false));
  }, [playlist, loading, id, activeOrgId, myOrgs, isPlayerOnly, refresh, setActiveOrg]);
  // After a switch, until the store holds that club's playlists.
  const switching = spaceTarget !== null && loadedOrgId !== spaceTarget;

  // The plays behind the playlist's clips, and the coach's own clips; clips not uploaded
  // yet, whose play the game data no longer has, or that couldn't be read are left out
  // (buildWatchItems).
  const items = useMemo(() => {
    if (!playlist) return [];
    const eventByKey = new Map<string, PlayByPlayEvent>();
    for (const item of playlist.items) {
      if (item.type !== "clip") continue;
      const event = matchLookup.get(item.matchId)?.events.find((e) => e.eventId === item.eventId);
      if (event) eventByKey.set(clipKey(item.matchId, item.eventId), event);
    }
    return buildWatchItems(playlist, eventByKey, { byId: customById, gameFor: (m) => matchLookup.get(m) });
  }, [playlist, matchLookup, customById]);

  /**
   * Multi-game playlists: a heading where each game's clips start, or, when
   * the coach mixed games out of order, the game on each row instead.
   */
  const gameGroups = useMemo(() => watchGameGroups(items, (m) => matchLookup.get(m)), [items, matchLookup]);
  /** The team behind each play, in the rows only when the list mixes teams. */
  const mixedTeams = useMemo(() => {
    const names = new Set<string>();
    for (const item of items) if (item.kind === "clip" && item.event.eventTeam?.teamName) names.add(item.event.eventTeam.teamName);
    return names.size > 1;
  }, [items]);
  const teamColor = useMemo(() => playlistTint(items, (m) => matchLookup.get(m), id ?? ""), [items, matchLookup, id]);
  const feedItem = useMemo(() => feedItems.find((f) => f.id === id) ?? null, [feedItems, id]);
  const progress = useMemo(
    () => (playlist ? watchProgress(playlist, clipViews, customById) : { watched: 0, total: 0 }),
    [playlist, clipViews, customById],
  );
  /** Where Play and Resume start: the first clip not yet watched. */
  const startKey = useMemo(() => (playlist ? firstUnwatchedKey(playlist, clipViews, customById) : null), [playlist, clipViews, customById]);

  const playlistId = playlist?.id ?? null;
  // The last clip watched during this visit finishes the playlist: a card and
  // a success tap, once. Only a live watch counts, never opening a playlist
  // that is already finished (its views come from the server).
  const [finished, setFinished] = useState(false);
  // Finishing a playlist with the player's own plays in it is the moment to point to My highlights (players only;
  // the rules on how often are lib/highlight-nudge.ts).
  const me = useMyLeaguePlayer();
  const userId = user?.id ?? null;
  useEffect(() => loadNudgeMemory(userId), [userId]);
  const nudgeMemory = useNudgeMemory();
  const myClips = useMemo(
    () => (me.player ? clipsOfPlayer(items.flatMap((i) => (i.kind === "clip" ? [i.event] : [])), me.player.personId) : 0),
    [items, me.player],
  );
  // Every face in the list: the league portraits of the players in its plays and of the first person
  // in each of the coach's own clips, read once per playlist.
  const personIds = useMemo(() => {
    const ids = new Set<string>();
    for (const i of items) {
      const k = watchFace(i)?.key;
      if (k) ids.add(k);
    }
    return [...ids].sort();
  }, [items]);
  const [photoKeys, setPhotoKeys] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (personIds.length === 0) return;
    let live = true;
    fetchPlayerPhotos(supabase, personIds)
      .then((m) => {
        if (live) setPhotoKeys(m);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [personIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const photoOf = useCallback(
    (e: PlayByPlayEvent) => {
      const k = personKey(e);
      return k ? playerPhotoUrl(MEDIA_BASE, photoKeys.get(k) ?? null, "S1") : null;
    },
    [photoKeys],
  );
  const myId = me.player?.personId ?? null;
  /** A row's face: the play's player, a custom clip's first person; null when it names nobody. */
  const faceOf = useCallback(
    (item: WatchItem) => {
      const f = watchFace(item);
      return f ? { name: f.name, photoUrl: playerPhotoUrl(MEDIA_BASE, photoKeys.get(f.key) ?? null, "S1") } : null;
    },
    [photoKeys],
  );
  /** How a custom clip reads: its title (never its labels), who is in it, where it starts when the title doesn't say, its length. */
  const customWords = (item: Extract<WatchItem, { kind: "custom" }>) => {
    const named = !!item.clip.name?.trim();
    const length = customFileLength(item);
    return {
      title: customWatchTitle(item, { clip: w.customClip, period: w.period }),
      people: customWatchPeople(item.clip),
      where: named ? momentWords(item.at, w.period) : null,
      length: length !== null ? lengthWords(length) : null,
    };
  };
  // The text colour marks your own plays (rings, story bar), as the Me tab does: never a colour guessed from the team name.
  const mineColour = myId ? colors.foreground : null;
  const [nudge, setNudge] = useState<"hidden" | "shown" | "gone">("hidden");
  useEffect(() => {
    if (!finished || nudge !== "hidden" || !isPlayerOnly || !nudgeMemory.loaded || myClips < NUDGE_MIN_CLIPS) return;
    if (!canShowNudge(nudgeMemory.memory, Date.now(), nudgeShownThisSession())) return;
    markNudgeShownThisSession();
    updateNudgeMemory((m) => nudgeShown(m, Date.now()));
    setNudge("shown");
    trackEvent("highlights_nudge_shown", { clips: myClips });
  }, [finished, nudge, isPlayerOnly, nudgeMemory, myClips]);
  const latest = useRef({ progress, clipViews });
  latest.current = { progress, clipViews };
  const onWatched = useCallback(
    (item: VideoWatchItem) => {
      if (!playlistId) return;
      const { progress: p, clipViews: seen } = latest.current;
      const isNew = !seen.has(watchViewKey(playlistId, item));
      recordWatched(playlistId, item);
      if (isNew && p.total > 0 && p.watched + 1 >= p.total) {
        setFinished(true);
        successHaptic();
      }
    },
    [playlistId, recordWatched],
  );
  const queue = useClipQueue({ items, onWatched });
  // The playing footage: a play's clip or a coach's own.
  const activeClip = queue.activeItem && queue.activeItem.kind !== "text" ? queue.activeItem : null;
  const activeCard = queue.activeItem?.kind === "text" ? queue.activeItem.card : null;

  const segments = useMemo<StorySegment[]>(
    () =>
      playlist
        ? items.map((i) => ({
            key: i.key,
            watched: i.kind !== "text" && clipViews.has(watchViewKey(playlist.id, i)),
            // Mine: a play the player made, a coach's own clip they are in.
            mine: isMyWatchItem(i, myId),
          }))
        : [],
    [items, clipViews, playlist, myId],
  );
  // The play card shows the playing clip, or before playback the one Play would start.
  const cardItem = queue.activeItem ?? items.find((i) => i.key === startKey) ?? items[0] ?? null;
  const cardIndex = cardItem ? items.findIndex((i) => i.key === cardItem.key) : -1;
  // What to watch after this one: the feed's next pick, never this playlist.
  const nextPlaylist = useMemo(() => {
    const hero = computeHero(feedItems.filter((f) => f.id !== id));
    return hero && hero.kind !== "done" ? hero.playlist : null;
  }, [feedItems, id]);
  const [nextGone, setNextGone] = useState(false);
  const { playFrom } = queue;
  const playOrResume = useCallback(() => {
    if (items.length > 0) playFrom(startKey ?? items[0].key);
  }, [items, startKey, playFrom]);

  // Resume (the feed's Resume button, or a deep link) starts at its clip once
  // the list is there. Each target is used once, so re-renders don't restart
  // playback, but a new one on a mounted screen still works.
  const consumedResumeRef = useRef<string | null>(null);
  useEffect(() => {
    const target = typeof resume === "string" && resume.length > 0 ? resume : null;
    if (!target || consumedResumeRef.current === target || items.length === 0) return;
    consumedResumeRef.current = target;
    playFrom(target);
  }, [resume, items.length, playFrom]);

  const onTogglePlay = () => {
    if (!queue.isQueueActive) playOrResume();
    else if (activeCard) queue.toggleCard();
    else queue.togglePlayback();
  };

  // Keep the playing row in view as the queue advances.
  const pill = useActivePill(queue.activeKey);
  const scrollRef = useRef<ScrollView>(null);
  const scroll = useRef({ y: 0, height: 0, rowsY: 0 });
  // The bar's small title comes in once the header's big one has scrolled under the player.
  const titleOpacity = useSharedValue(0);
  const titleBottom = useRef(Number.POSITIVE_INFINITY);
  const titleShown = useRef(false);
  const syncBarTitle = useCallback(() => {
    const show = scroll.current.y > titleBottom.current - 4;
    if (show === titleShown.current) return;
    titleShown.current = show;
    titleOpacity.value = reduceMotion ? (show ? 1 : 0) : withTiming(show ? 1 : 0, { duration: 180 });
  }, [titleOpacity, reduceMotion]);
  const { frames } = pill;
  /** A row that should come into view once it has been laid out (a resume lands below the header). */
  const pendingReveal = useRef<string | null>(null);
  /** When the reader last scrolled by hand: the list doesn't move under them for a while after. */
  const lastDrag = useRef(0);
  const revealActive = useCallback(
    (key: string | null) => {
      if (!key) return;
      const f = frames.current.get(key);
      if (!f) {
        pendingReveal.current = key;
        return;
      }
      pendingReveal.current = null;
      const s = scroll.current;
      const top = s.rowsY + f.y;
      const bottom = top + f.height;
      if (top < s.y) scrollRef.current?.scrollTo({ y: Math.max(0, top - 8), animated: !reduceMotion });
      else if (bottom > s.y + s.height) scrollRef.current?.scrollTo({ y: bottom - s.height + 8, animated: !reduceMotion });
    },
    [frames, reduceMotion],
  );
  useEffect(() => {
    if (Date.now() - lastDrag.current < FOLLOW_PAUSE_MS) return;
    revealActive(queue.activeKey);
  }, [queue.activeKey, revealActive]);
  const onRowLayout = useCallback(
    (key: string) => {
      const report = pill.onRowLayout(key);
      return (e: LayoutChangeEvent) => {
        report(e);
        // After this frame, so the list's own offset (rowsY) is in too.
        if (pendingReveal.current === key) requestAnimationFrame(() => revealActive(key));
      };
    },
    [pill, revealActive],
  );

  if (!playlist && (loading || resolving || switching)) {
    return (
      <Screen title="" leading={<GlassBackButton label={w.back} />} glassBar scroll={false}>
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.mutedForeground} />
        </View>
      </Screen>
    );
  }

  if (!playlist) {
    return (
      <Screen title="" leading={<GlassBackButton label={w.back} />} glassBar scroll={false}>
        <StatusScreen
          icon="playlists"
          title={w.unavailableTitle}
          body={w.unavailableBody}
          actions={<Button onPress={() => router.back()}>{w.backToPlaylists}</Button>}
        />
      </Screen>
    );
  }

  const idleLabel =
    items.length > 0 && !queue.isQueueActive ? (progress.watched > 0 && progress.watched < progress.total ? w.resume : w.play) : null;
  const queuePaused = activeCard ? queue.cardPaused : queue.paused && !queue.holding;
  const headerAction: HeaderAction | null =
    items.length === 0 ? null : !queue.isQueueActive ? (idleLabel === w.resume ? "resume" : "play") : queuePaused ? "play" : "pause";
  const shared = relativeTimeLang(feedItem?.sharedAt ?? playlist.sharedAt, lang);
  const cardCount = items.filter((i) => i.kind === "text").length;
  const meta = [w.clips(progress.total), cardCount > 0 ? w.cards(cardCount) : null, shared ? w.shared(shared) : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <Screen
      title={playlist.name}
      leading={<GlassBackButton label={w.back} />}
      glassBar
      titleOpacity={titleOpacity}
      scroll={false}
      barHidden={fullscreen.active}
    >
      <Stack.Screen
        options={{
          // The back swipe only from the edge (iOS 26's full-width swipe would
          // take the scrubber's drag), and not at all while scrubbing or in full screen.
          fullScreenGestureEnabled: false,
          gestureEnabled: !fullscreen.active && !scrubbing,
          autoHideHomeIndicator: fullscreen.active,
          navigationBarHidden: fullscreen.active,
        }}
      />
      <StatusBar hidden={fullscreen.active} animated />

      {/* Upright, the player sits under the bar at 16:9; in full screen the
          same view fills the window, so playback carries on untouched. */}
      <View style={fullscreen.active ? [StyleSheet.absoluteFill, { zIndex: 10 }] : { width: "100%", aspectRatio: 16 / 9 }}>
        <PlayerStage
          player={queue.player}
          duration={activeClip ? queue.duration : null}
          canScrub={canScrub}
          // A held frame is part of playback: the controls read "playing".
          paused={activeCard ? queue.cardPaused : !queue.isQueueActive || (queue.paused && !queue.holding)}
          onTogglePlay={onTogglePlay}
          transport={{
            isQueueActive: queue.isQueueActive,
            canPrev: queue.canPrev,
            canNext: queue.canNext,
            onPrev: queue.prev,
            onNext: queue.next,
            onReplay: queue.replay,
            onStop: queue.stop,
          }}
          speed={queue.speed}
          onSpeedChange={queue.setSpeed}
          fullscreen={fullscreen}
          title={playlist.name}
          position={queue.position >= 0 ? { index: queue.position, total: items.length } : null}
          buffering={!!activeClip && queue.loading}
          failed={!!activeClip && queue.failed}
          idleLabel={idleLabel}
          cardShowing={!!activeCard}
          onScrubbingChange={(on) => {
            // A scrub ends a hold where it stands, or its timer would play mid-scrub.
            if (on) queue.cancelHold();
            setScrubbing(on);
          }}
          drawings={activeClip?.drawings}
          slows={activeClip?.slowMotion}
          cover={<IdleCover url={cardItem && cardItem.kind !== "text" ? cardItem.r2Url : null} label={idleLabel ?? w.play} onPlay={items.length > 0 ? playOrResume : undefined} />}
        >
          {activeCard && <CardStage key={queue.activeKey} card={activeCard} fullscreen={fullscreen.active} />}
          {queue.shownDrawing && !activeCard && <DrawingLayer key={queue.shownDrawing.id} shapes={queue.shownDrawing.shapes} step={drawingStep(queue.shownDrawing)} />}
          {activeClip?.note && !activeCard && <ClipCaption key={activeClip.key} text={activeClip.note} />}
        </PlayerStage>
        <StoryBar segments={segments} activeKey={queue.activeKey} player={queue.player} duration={activeClip ? queue.duration : null} mineColour={mineColour} />
      </View>

      {!fullscreen.active && cardItem?.kind === "custom" ? (
        <CustomClipCard
          clipKey={cardItem.key}
          {...customWords(cardItem)}
          face={faceOf(cardItem)}
          frameUrl={cardItem.r2Url}
          mine={isMyWatchItem(cardItem, myId)}
          colour={mineColour}
          position={cardIndex + 1}
          total={items.length}
          canPrev={queue.isQueueActive ? queue.canPrev : false}
          canNext={queue.isQueueActive ? queue.canNext : cardIndex < items.length - 1}
          onPrev={queue.prev}
          onNext={queue.isQueueActive ? queue.next : () => playFrom(items[Math.min(items.length - 1, cardIndex + 1)].key)}
        />
      ) : null}
      {!fullscreen.active && cardItem?.kind === "clip" ? (
        <PlayCard
          event={cardItem.event}
          photoUrl={photoOf(cardItem.event)}
          part={myPart(cardItem.event, myId)}
          colour={mineColour}
          position={cardIndex + 1}
          total={items.length}
          canPrev={queue.isQueueActive ? queue.canPrev : false}
          canNext={queue.isQueueActive ? queue.canNext : cardIndex < items.length - 1}
          onPrev={queue.prev}
          onNext={queue.isQueueActive ? queue.next : () => playFrom(items[Math.min(items.length - 1, cardIndex + 1)].key)}
        />
      ) : null}

      <ScrollView
        ref={scrollRef}
        // Under the full-screen player, out of reach and out of VoiceOver's way.
        accessibilityElementsHidden={fullscreen.active}
        importantForAccessibility={fullscreen.active ? "no-hide-descendants" : "auto"}
        className="flex-1"
        contentContainerClassName="pb-10"
        scrollEventThrottle={32}
        onScrollBeginDrag={() => {
          lastDrag.current = Date.now();
          pendingReveal.current = null;
        }}
        onScrollEndDrag={() => {
          lastDrag.current = Date.now();
        }}
        onScroll={(e) => {
          scroll.current.y = e.nativeEvent.contentOffset.y;
          syncBarTitle();
        }}
        onLayout={(e) => {
          scroll.current.height = e.nativeEvent.layout.height;
        }}
      >
        <WatchHeader
          color={null}
          sharerName={feedItem?.sharerName}
          sharerAvatarUrl={feedItem?.sharerAvatarUrl}
          source={feedItem?.teamNames?.join(", ")}
          title={playlist.name}
          meta={meta}
          watched={progress.watched}
          total={progress.total}
          action={headerAction}
          onAction={onTogglePlay}
          onTitleLayout={(bottom) => {
            titleBottom.current = bottom;
            syncBarTitle();
          }}
        />

        {items.length === 0 ? (
          <Text variant="subheadline" className="px-6 py-8 text-center text-muted-foreground">
            {isCoachOrAdmin ? w.noClipsCoach : w.noClipsPlayer}
          </Text>
        ) : (
          <View
            onLayout={(e) => {
              scroll.current.rowsY = e.nativeEvent.layout.y;
            }}
          >
            {finished ? <FinishedCard total={progress.total} color={teamColor} /> : null}
            {finished && nextPlaylist && !nextGone ? (
              <NextPlaylistCard
                playlist={nextPlaylist}
                autoplay={!isCoachOrAdmin}
                onPlay={() => {
                  setNextGone(true);
                  resumePlaylist(nextPlaylist.id);
                }}
                onStay={() => setNextGone(true)}
              />
            ) : null}
            {nudge === "shown" ? (
              <HighlightNudge
                clips={myClips}
                color={teamColor}
                onOpen={() => {
                  trackEvent("highlights_nudge_opened", { clips: myClips });
                  setNudge("gone");
                  router.push("/highlights");
                }}
                onDismiss={() => {
                  trackEvent("highlights_nudge_dismissed", { clips: myClips });
                  updateNudgeMemory(nudgeDismissed);
                  setNudge("gone");
                }}
              />
            ) : null}
            <ActivePill style={pill.style} />
            {items.map((item, i) => {
              const group = gameGroups.mode === "headings" ? gameGroups.at.get(i) : undefined;
              const row =
                item.kind === "text" ? (
                  <WatchTextCardRow
                    key={item.key}
                    card={item.card}
                    active={queue.activeKey === item.key}
                    onPlay={() => playFrom(item.key)}
                    onLayout={onRowLayout(item.key)}
                  />
                ) : item.kind === "custom" ? (
                  <WatchCustomRow
                    key={item.key}
                    {...customWords(item)}
                    face={faceOf(item)}
                    frameUrl={item.r2Url}
                    game={gameGroups.mode === "inline" ? gameGroups.label.get(i) : undefined}
                    note={item.note}
                    drawings={item.drawings?.length ?? 0}
                    watched={clipViews.has(watchViewKey(playlist.id, item))}
                    active={queue.activeKey === item.key}
                    ring={isMyWatchItem(item, myId) ? mineColour : null}
                    onPlay={() => playFrom(item.key)}
                    onLayout={onRowLayout(item.key)}
                  />
                ) : (
                  <WatchClipRow
                    key={item.key}
                    event={item.event}
                    team={mixedTeams ? item.event.eventTeam?.teamName : undefined}
                    game={gameGroups.mode === "inline" ? gameGroups.label.get(i) : undefined}
                    note={item.note}
                    drawings={item.drawings?.length ?? 0}
                    watched={clipViews.has(watchViewKey(playlist.id, item))}
                    active={queue.activeKey === item.key}
                    photoUrl={photoOf(item.event)}
                    ring={myPart(item.event, myId) === "actor" ? mineColour : null}
                    onPlay={() => playFrom(item.key)}
                    onLayout={onRowLayout(item.key)}
                  />
                );
              return group ? [<WatchGroupHeader key={`g-${item.key}`} game={group} />, row] : row;
            })}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

/** Before playback: a real frame from the clip Play starts at, darkened, with an ink play disc and the word. */
function IdleCover({ url, label, onPlay }: { url: string | null; label: string; onPlay?: () => void }) {
  return (
    <Tappable scaleTo={1} accessibilityRole="button" accessibilityLabel={label} onPress={onPlay} style={StyleSheet.absoluteFill} disabled={!onPlay}>
      <ClipFrame url={url} radius={0} style={StyleSheet.absoluteFill} fallback={<View />}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.35)", alignItems: "center", justifyContent: "center", gap: 8 }]}>
          <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", paddingLeft: 4 }}>
            <Icon name="play" size={28} color="#111" />
          </View>
          <Text variant="subheadline" className="font-semibold" style={{ color: "#fff" }}>
            {label}
          </Text>
        </View>
      </ClipFrame>
    </Tappable>
  );
}
