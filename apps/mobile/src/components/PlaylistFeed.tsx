/**
 * What was shared with me (the player's Playlists, a coach's Shared with me),
 * grouped by when it was shared (This week, Last week, then by month),
 * newest first, so this week's scouting is what a player sees first. Each
 * row leads with a real frame from the playlist's first clip (ClipFrame),
 * "New" or the progress drawn on the frame, then the name and one quiet line
 * (who, how much, when). A row names its team only when it differs from the
 * team most of the feed is from ("Just for you" on a personal share), so the
 * same label isn't repeated down the page. Rows sit on the page with no cards
 * or dividers; a watched one dims. A started playlist resumes where it
 * stopped; the screen's Up next card does the same for the one to watch
 * next. The watch filter is the screen's chips, team and coach its pop-up
 * menu; this component only reads them. Renders inside the screen's scroll
 * view.
 */
import { useMemo } from "react";
import { View } from "react-native";
import {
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
import { useLargeText } from "@/lib/a11y";
import { useThemeColors } from "@/lib/theme-context";
import { useCopy, useLang } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";
import { relativeTimeLang, sectionTitle } from "@/lib/format-lang";
import { cn } from "@/lib/cn";
import { ClipFrame } from "@/components/media/ClipFrame";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { TextButton } from "@/components/ui/Row";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

export type { FeedPlaylist };

export interface FeedFilters {
  watch: WatchFilter;
  source: string;
  sharer: string;
}

export const NO_FEED_FILTERS: FeedFilters = { watch: "all", source: "all", sharer: "all" };

const FRAME_W = 104;
const FRAME_H = 58;

/** The label most of the feed shares (its usual team), so rows only name a team when it differs. */
function usualSource(playlists: FeedPlaylist[]): string | null {
  const counts = new Map<string, number>();
  for (const p of playlists) {
    const s = feedSourceLabel(p);
    if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let best: string | null = null;
  let n = 0;
  for (const [s, c] of counts) if (c > n) [best, n] = [s, c];
  return best;
}

function FeedRow({
  playlist,
  usual,
  onOpen,
  onResume,
}: {
  playlist: FeedPlaylist;
  /** The feed's usual team: a row names its own only when it differs. */
  usual: string | null;
  onOpen: () => void;
  onResume: () => void;
}) {
  const colors = useThemeColors();
  const t = useCopy(PLAYLISTS_COPY);
  const lang = useLang();
  const large = useLargeText();
  const state = watchStateOf(playlist);
  const emptyList = playlist.clipCount === 0;
  const rawSource = feedSourceLabel(playlist);
  const source = rawSource && rawSource !== usual ? (playlist.isDirect && !(playlist.teamNames ?? []).length ? t.justForYou : rawSource) : null;
  const who = playlist.sharerName ?? t.aCoach;
  const meta =
    state === "progress"
      ? [who, t.ofWatched(playlist.watchedCount, playlist.clipCount)].join(" · ")
      : [who, emptyList ? t.empty : t.clips(playlist.clipCount), relativeTimeLang(playlist.sharedAt, lang)].filter(Boolean).join(" · ");
  const progress = playlist.clipCount > 0 ? playlist.watchedCount / playlist.clipCount : 0;
  return (
    <Tappable
      scaleTo={1}
      accessibilityRole="button"
      accessibilityLabel={[`${playlist.name}${state === "watched" ? `, ${t.watchedA11y}` : state === "new" && !emptyList ? `, ${t.newLabel}` : ""}`, source, meta]
        .filter(Boolean)
        .join(". ")}
      accessibilityHint={state === "progress" ? t.resumeHint : undefined}
      // A started playlist goes on from where the player stopped.
      onPress={state === "progress" ? onResume : onOpen}
      className={({ pressed }) => cn("flex-row items-center gap-3.5 px-4 py-2", pressed && "bg-fill-2")}
    >
      <ClipFrame url={playlist.posterClipUrl} radius={10} style={[{ width: FRAME_W, height: FRAME_H }, state === "watched" || emptyList ? { opacity: 0.55 } : null]}>
        {state === "new" && !emptyList ? (
          <View style={{ position: "absolute", left: 5, top: 5, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, backgroundColor: colors.foreground }}>
            <Text maxFontSizeMultiplier={1.2} style={{ fontSize: 11, lineHeight: 15, fontWeight: "600", color: colors.background }}>
              {t.newLabel}
            </Text>
          </View>
        ) : null}
        {state === "progress" ? (
          <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 3, backgroundColor: "rgba(255,255,255,0.3)" }}>
            <View style={{ width: `${Math.round(Math.max(0.04, Math.min(1, progress)) * 100)}%`, height: "100%", backgroundColor: "#fff" }} />
          </View>
        ) : null}
        {state === "watched" && !emptyList ? (
          <View style={{ position: "absolute", right: 5, bottom: 5, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }}>
            <Icon name="check" size={13} strokeWidth={2.5} color="#fff" />
          </View>
        ) : null}
      </ClipFrame>
      <View className="min-w-0 flex-1">
        {source ? (
          <Text variant="footnote" numberOfLines={1} className="text-muted-foreground">
            {source}
          </Text>
        ) : null}
        <Text numberOfLines={large ? 3 : 2} className={cn("font-semibold", (state === "watched" || emptyList) && "text-muted-foreground")} style={{ fontSize: 16, lineHeight: 21 }}>
          {playlist.name}
        </Text>
        <Text variant="subheadline" nums numberOfLines={large ? undefined : 1} className="mt-0.5 text-muted-foreground">
          {meta}
        </Text>
      </View>
    </Tappable>
  );
}

/** The empty feed: the rows it will hold, ghosted, and one line on what arrives. */
function EmptyFeed({ coach }: { coach: boolean }) {
  const colors = useThemeColors();
  const t = useCopy(PLAYLISTS_COPY);
  return (
    <View className="gap-5 pt-4">
      <View style={{ opacity: 0.5 }} accessible={false} importantForAccessibility="no-hide-descendants">
        {[0.72, 0.55, 0.64].map((w, i) => (
          <View key={i} className="flex-row items-center gap-3.5 px-4 py-2">
            <View style={{ width: FRAME_W, height: FRAME_H, borderRadius: 10, backgroundColor: colors.fill2 }} />
            <View className="flex-1 gap-2">
              <View style={{ width: `${w * 100}%`, height: 12, borderRadius: 6, backgroundColor: colors.fill3 }} />
              <View style={{ width: `${w * 60}%`, height: 10, borderRadius: 5, backgroundColor: colors.fill2 }} />
            </View>
          </View>
        ))}
      </View>
      <View className="items-center gap-1 px-6">
        <Text variant="headline" className="text-center">
          {coach ? t.emptyCoachTitle : t.emptyTitle}
        </Text>
        <Text variant="subheadline" className="text-center text-muted-foreground">
          {coach ? t.emptyCoachBody : t.emptyBody}
        </Text>
      </View>
    </View>
  );
}

export function PlaylistFeed({
  playlists,
  query,
  filters,
  onClearFilters,
  onOpen,
  onResume,
  coach = false,
}: {
  playlists: FeedPlaylist[];
  /** From the search capsule. */
  query: string;
  filters: FeedFilters;
  /** Resets the filters and the search. */
  onClearFilters: () => void;
  onOpen: (id: string) => void;
  onResume: (id: string) => void;
  /** A coach's Shared with me (its own empty copy). */
  coach?: boolean;
}) {
  const t = useCopy(PLAYLISTS_COPY);
  const lang = useLang();
  const { watch, source, sharer } = filters;
  // Filtering and counts live in @scoutable/shared/lib/playlist-feed, the weeks in share-time (both tested).
  const inSource = useMemo(() => filterFeed(playlists, { query, sharer, source }), [playlists, source, sharer, query]);
  const visible = useMemo(() => [...visibleFeed(inSource, watch)].sort(byNewest), [inSource, watch]);
  const sections = useMemo(() => shareTimeSections(visible, (p) => p.sharedAt), [visible]);
  // Over every playlist, not the filtered view, so labels don't come and go with a filter.
  const usual = useMemo(() => usualSource(playlists), [playlists]);

  if (playlists.length === 0) return <EmptyFeed coach={coach} />;

  if (visible.length === 0) {
    return (
      <EmptyState title={t.noMatchTitle} body={t.noMatchBody} action={<TextButton label={t.clearFilters} onPress={onClearFilters} />} />
    );
  }

  return (
    <View>
      {sections.map((s, i) => (
        <View key={s.key}>
          <Text
            variant="subheadline"
            accessibilityRole="header"
            maxFontSizeMultiplier={1.4}
            className={cn("px-4 pb-1 font-semibold text-muted-foreground", i === 0 ? "pt-2" : "pt-6")}
          >
            {sectionTitle(s.key, s.title, lang)}
          </Text>
          {s.items.map((p) => (
            <FeedRow key={p.id} playlist={p} usual={usual} onOpen={() => onOpen(p.id)} onResume={() => onResume(p.id)} />
          ))}
        </View>
      ))}
    </View>
  );
}
