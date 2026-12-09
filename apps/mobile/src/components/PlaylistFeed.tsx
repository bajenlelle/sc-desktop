/**
 * What was shared with me (the player's My playlists, a coach's Shared with
 * me), as a music app's library: grouped by when it was shared (This week,
 * Last week, then by month, the titles in the watch screen's condensed
 * type), newest first, so this week's scouting is what a player sees first.
 * Each row: the playlist's cover (its team's colour and code, the colour the
 * watch screen wears for it), the team above the name once the feed mixes
 * teams, the name, one quiet line (who, how much, when), a thin progress bar
 * while started, and a primary dot while new (a check once watched). Rows
 * sit on the page with no cards or dividers. A started playlist resumes
 * where it stopped; the screen's Up next card does the same for the one to
 * watch next. The watch filter is the screen's chips, team and coach its
 * pop-up menu; this component only reads them. Renders inside the screen's
 * scroll view.
 */
import { useMemo } from "react";
import { View } from "react-native";
import {
  feedHasSeveralSources,
  feedSourceLabel,
  filterFeed,
  visibleFeed,
  watchStateOf,
  byNewest,
  type FeedPlaylist,
  type WatchFilter,
  type WatchState,
} from "@scoutable/shared/lib/playlist-feed";
import { shareTimeSections } from "@scoutable/shared/lib/share-time";
import type { PlaylistCover } from "@scoutable/shared/lib/playlist-cover";
import { initials, relativeTime } from "@/lib/format";
import { displayStyle } from "@/lib/fonts";
import { useLargeText } from "@/lib/a11y";
import { useThemeColors } from "@/lib/theme-context";
import { cn } from "@/lib/cn";
import { CoverArt } from "@/components/feed/CoverArt";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { Dot, TextButton } from "@/components/ui/Row";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

export type { FeedPlaylist };

export interface FeedFilters {
  watch: WatchFilter;
  source: string;
  sharer: string;
}

export const NO_FEED_FILTERS: FeedFilters = { watch: "all", source: "all", sharer: "all" };

const COVER = 52;

function clipsLabel(n: number): string {
  return `${n} clip${n === 1 ? "" : "s"}`;
}

/** "New · Karin Ahl · 12 clips · 2d ago", "Karin Ahl · 2 of 6 watched", "Mats Ek · 9 clips · 21 Oct". */
function metaLine(p: FeedPlaylist, state: WatchState): string {
  const who = p.sharerName ?? "A coach";
  if (state === "progress") return `${who} · ${p.watchedCount} of ${p.clipCount} watched`;
  return [state === "new" ? "New" : null, who, clipsLabel(p.clipCount), relativeTime(p.sharedAt)].filter(Boolean).join(" · ");
}

/** How far a started playlist is watched, as a thin bar under its row (a music app's podcast progress). */
function ProgressBar({ value }: { value: number }) {
  const colors = useThemeColors();
  return (
    <View style={{ height: 3, borderRadius: 2, backgroundColor: colors.fill2, overflow: "hidden", marginTop: 6 }}>
      <View style={{ width: `${Math.round(Math.max(0.04, Math.min(1, value)) * 100)}%`, height: "100%", backgroundColor: colors.foreground }} />
    </View>
  );
}

function FeedRow({
  playlist,
  cover,
  showSource,
  onOpen,
  onResume,
}: {
  playlist: FeedPlaylist;
  /** The playlist's cover (lib/playlist-cover.ts); a plain tint while its games load. */
  cover: PlaylistCover | undefined;
  /** The team above the name, once the feed mixes teams (feedHasSeveralSources). */
  showSource: boolean;
  onOpen: () => void;
  onResume: () => void;
}) {
  const colors = useThemeColors();
  const large = useLargeText();
  const state = watchStateOf(playlist);
  const source = showSource ? feedSourceLabel(playlist) : null;
  const meta = metaLine(playlist, state);
  const progress = playlist.clipCount > 0 ? playlist.watchedCount / playlist.clipCount : 0;
  return (
    <Tappable
      scaleTo={1}
      accessibilityRole="button"
      accessibilityLabel={[`${playlist.name}${state === "watched" ? ", watched" : ""}`, source, meta].filter(Boolean).join(". ")}
      accessibilityHint={state === "progress" ? "Resumes where you stopped" : undefined}
      // A started playlist goes on from where the player stopped.
      onPress={state === "progress" ? onResume : onOpen}
      className={({ pressed }) => cn("flex-row items-center gap-3.5 px-4 py-2.5", pressed && "bg-fill-1")}
    >
      <CoverArt
        tint={cover?.tint ?? colors.fill2}
        label={cover?.code ?? initials(playlist.name)}
        labelSize={17}
        radius={8}
        style={[{ width: COVER, height: COVER }, state === "watched" ? { opacity: 0.6 } : null]}
      />
      <View className="min-w-0 flex-1">
        {source ? (
          <Text variant="footnote" numberOfLines={large ? 2 : 1} className="text-muted-foreground">
            {source}
          </Text>
        ) : null}
        <Text numberOfLines={large ? 3 : 2}>{playlist.name}</Text>
        <Text variant="subheadline" nums numberOfLines={large ? undefined : 1} className="mt-0.5 text-muted-foreground">
          {meta}
        </Text>
        {state === "progress" ? <ProgressBar value={progress} /> : null}
      </View>
      {state === "new" ? (
        <Dot color={colors.foreground} />
      ) : state === "watched" ? (
        <Icon name="check" size={16} color={colors.mutedForeground} />
      ) : null}
    </Tappable>
  );
}

/**
 * The empty feed: a dimmed sample cover in the player's team colour, so the
 * first visit shows what will arrive rather than a grey icon.
 */
function EmptyFeed({ tint, body }: { tint: string | null; body?: string }) {
  const colors = useThemeColors();
  return (
    <View className="gap-4 px-4 pt-4">
      <View style={{ opacity: 0.55 }}>
        <CoverArt
          tint={tint ?? colors.fill3}
          label="Your first playlist"
          labelSize={34}
          radius={14}
          codes={[
            { label: "3PT", n: 1 },
            { label: "STL", n: 1 },
            { label: "BLK", n: 1 },
          ]}
          style={{ height: 150, borderWidth: 1.5, borderStyle: "dashed", borderColor: "rgba(255,255,255,0.3)" }}
        />
      </View>
      <View className="items-center gap-1 px-4">
        <Text variant="headline" className="text-center">
          {body ? "No playlists yet" : "Your coach's clips land here"}
        </Text>
        <Text variant="subheadline" className="text-center text-muted-foreground">
          {body ?? "After a game, your coach sends the plays to watch. They show up here."}
        </Text>
      </View>
    </View>
  );
}

export function PlaylistFeed({
  playlists,
  covers,
  emptyTint,
  query,
  filters,
  onClearFilters,
  onOpen,
  onResume,
  emptyCopy,
}: {
  playlists: FeedPlaylist[];
  /** Each playlist's cover, by id (lib/playlist-cover.ts). */
  covers: ReadonlyMap<string, PlaylistCover>;
  /** The player's team colour, for the empty feed's sample cover. */
  emptyTint: string | null;
  /** From the search capsule. */
  query: string;
  filters: FeedFilters;
  /** Resets the filters and the search. */
  onClearFilters: () => void;
  onOpen: (id: string) => void;
  onResume: (id: string) => void;
  /** Overrides the no-playlists body copy (coaches get non-player phrasing). */
  emptyCopy?: string;
}) {
  const { watch, source, sharer } = filters;
  // Filtering and counts live in @scoutable/shared/lib/playlist-feed, the weeks in share-time (both tested).
  const inSource = useMemo(() => filterFeed(playlists, { query, sharer, source }), [playlists, source, sharer, query]);
  const visible = useMemo(() => [...visibleFeed(inSource, watch)].sort(byNewest), [inSource, watch]);
  const sections = useMemo(() => shareTimeSections(visible, (p) => p.sharedAt), [visible]);
  // Over every playlist, not the filtered view, so labels don't come and go with a filter.
  const showSource = useMemo(() => feedHasSeveralSources(playlists), [playlists]);

  if (playlists.length === 0) return <EmptyFeed tint={emptyTint} body={emptyCopy} />;

  if (visible.length === 0) {
    return (
      <EmptyState
        title="Nothing matches"
        body="No playlists match these filters."
        action={<TextButton label="Clear filters" onPress={onClearFilters} />}
      />
    );
  }

  return (
    <View>
      {sections.map((s, i) => (
        <View key={s.key}>
          <Text
            accessibilityRole="header"
            maxFontSizeMultiplier={1.4}
            className={cn("px-4 pb-1.5 text-muted-foreground", i === 0 ? "pt-2" : "pt-6")}
            style={[displayStyle(700), { fontSize: 17, letterSpacing: 0.8, textTransform: "uppercase" }]}
          >
            {s.title}
          </Text>
          {s.items.map((p) => (
            <FeedRow key={p.id} playlist={p} cover={covers.get(p.id)} showSource={showSource} onOpen={() => onOpen(p.id)} onResume={() => onResume(p.id)} />
          ))}
        </View>
      ))}
    </View>
  );
}
