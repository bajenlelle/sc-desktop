/**
 * The watch screen's list rows: a face in front (the league portrait of the
 * player in the play, ringed in the signed-in player's colour when it's
 * theirs), the play in bold in the reader's language ("Trea i"), and one
 * quiet line with who and when ("Pedro Lelo Hök · P2 05:12"). A watched clip
 * dims with a check on the face; the playing one shows moving bars over the
 * face and sits on the one neutral pill that springs from row to row
 * (ActivePill). Text and stats cards get the same row with a glyph tile.
 */
import { ClipFrame } from "@/components/media/ClipFrame";
import { PlayFace } from "@/components/media/PlayFace";
import { useCopy, useLang } from "@/lib/i18n";
import { WATCH_COPY } from "@/lib/i18n/messages/watch";
import { eventLabelIn } from "@scoutable/shared/lib/event-labels";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSpring,
  withTiming,
  Easing,
} from "react-native-reanimated";
import { eventHue, eventLabel, eventShortLabel, formatGameClock, periodLabel, playerName } from "@scoutable/shared/lib/events";
import { cardRowSummary } from "@scoutable/shared/lib/stats-card";
import type { GameHeading } from "@scoutable/shared/lib/watch-groups";
import { shortTeamName } from "@scoutable/shared/lib/team-names";
import { shortDate } from "@/lib/format";
import { rgba } from "@scoutable/shared/lib/theme-derived";
import type { PlayByPlayEvent, PlaylistTextCard } from "@scoutable/shared/types/match";
import { Icon } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { displayStyle } from "@/lib/fonts";
import { springs } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme-context";
import { cn } from "@/lib/cn";

const TILE = 44;

/**
 * "3PT made · Q2 05:12 · ALV–FRY · Viby": what the play was and when (the game only when the list mixes games out
 * of order, the team, without its club words, only when the list mixes teams).
 */
function clipMeta(event: PlayByPlayEvent, withLabel: boolean, team?: string, game?: string): string {
  return [withLabel ? eventLabel(event) : null, `${periodLabel(event.period)} ${formatGameClock(event.gameClockTime)}`, game, team ? shortTeamName(team) : null]
    .filter(Boolean)
    .join(" · ");
}

/** Three bars rising and falling, as a music app marks the playing track; still under Reduce Motion. */
function PlayingBars({ color }: { color: string }) {
  const reduceMotion = useReducedMotion();
  return (
    <View accessible={false} importantForAccessibility="no" style={{ flexDirection: "row", alignItems: "flex-end", gap: 2.5, height: 16 }}>
      {[0, 1, 2].map((i) => (
        <Bar key={i} index={i} color={color} still={reduceMotion} />
      ))}
    </View>
  );
}

const STILL_HEIGHTS = [10, 16, 7];

function Bar({ index, color, still }: { index: number; color: string; still: boolean }) {
  const h = useSharedValue(STILL_HEIGHTS[index]);
  useEffect(() => {
    if (still) {
      h.value = STILL_HEIGHTS[index];
      return;
    }
    h.value = 4;
    h.value = withDelay(
      index * 160,
      withRepeat(withTiming(16, { duration: 420 + index * 70, easing: Easing.inOut(Easing.quad) }), -1, true),
    );
    return () => cancelAnimation(h);
  }, [still, index, h]);
  const style = useAnimatedStyle(() => ({ height: h.value }));
  return <Animated.View style={[{ width: 3, borderRadius: 1.5, backgroundColor: color }, style]} />;
}

/**
 * The square in front of a row: a play's code (or a card's glyph) on a soft
 * wash of its colour, a check on its corner once watched, moving bars while
 * it plays.
 */
export function PlayTile({
  code,
  glyph,
  color,
  watched,
  playing,
}: {
  code?: string;
  glyph?: ReactNode;
  /** The colour family; null for a neutral tile (cards). */
  color: string | null;
  watched?: boolean;
  playing: boolean;
}) {
  const colors = useThemeColors();
  const tint = color ?? colors.foreground;
  return (
    <View
      style={{
        width: TILE,
        height: TILE,
        borderRadius: 11,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: color ? rgba(color, 0.15) : colors.fill2,
      }}
    >
      {playing ? (
        <PlayingBars color={colors.foreground} />
      ) : code ? (
        <Text
          accessible={false}
          maxFontSizeMultiplier={1.2}
          style={[displayStyle(800), { fontSize: code.length > 2 ? 16 : 18, lineHeight: 20, letterSpacing: 0.2, color: tint }]}
        >
          {code}
        </Text>
      ) : (
        glyph
      )}
      {watched && !playing ? (
        // A ring of the page colour cuts the badge out of the tile.
        <View
          style={{
            position: "absolute",
            right: -4,
            bottom: -4,
            width: 18,
            height: 18,
            borderRadius: 9,
            backgroundColor: colors.background,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: colors.mutedForeground, alignItems: "center", justifyContent: "center" }}>
            <Icon name="check" size={10} strokeWidth={3} color={colors.background} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A row's words and trailing marks, shared by clips and cards. */
function RowBody({
  tile,
  title,
  titleLines = 1,
  meta,
  note,
  drawings = 0,
  active,
  watched,
}: {
  tile: ReactNode;
  title: string;
  titleLines?: number;
  meta: string;
  note?: boolean;
  drawings?: number;
  active: boolean;
  watched?: boolean;
}) {
  const colors = useThemeColors();
  return (
    <>
      {tile}
      <View className="min-w-0 flex-1">
        <Text
          variant="callout"
          numberOfLines={titleLines}
          className={cn(active ? "font-semibold" : "font-medium", watched && !active && "text-muted-foreground")}
        >
          {title}
        </Text>
        <Text variant="footnote" nums numberOfLines={1} className="mt-0.5 text-muted-foreground">
          {meta}
        </Text>
      </View>
      {note || drawings > 0 ? (
        <View className="shrink-0 flex-row items-center gap-2">
          {note ? <Icon name="note" size={15} color={colors.mutedForeground} /> : null}
          {drawings > 0 ? <Icon name="draw" size={15} color={colors.mutedForeground} /> : null}
        </View>
      ) : null}
    </>
  );
}

const rowClass = (active: boolean) => ({ pressed }: { pressed: boolean }) =>
  cn("min-h-[60px] flex-row items-center gap-3 px-4 py-2", pressed && !active && "bg-fill-1");

export function WatchClipRow({
  event,
  team,
  game,
  note,
  drawings = 0,
  watched,
  active,
  photoUrl,
  ring,
  onPlay,
  onLayout,
}: {
  event: PlayByPlayEvent;
  /** The play's team, shown only when the playlist mixes teams. */
  team?: string;
  /** The play's game ("ALV–FRY"), shown only when the playlist mixes games out of order (watchGameGroups). */
  game?: string;
  note?: string;
  /** How many drawings the coach made on the clip. */
  drawings?: number;
  watched: boolean;
  active: boolean;
  /** The league portrait of the player in the play. */
  photoUrl?: string | null;
  /** The signed-in player's colour when the play is theirs. */
  ring?: string | null;
  onPlay: () => void;
  onLayout?: (e: LayoutChangeEvent) => void;
}) {
  const colors = useThemeColors();
  const lang = useLang();
  const w = useCopy(WATCH_COPY);
  const player = event.player ? playerName(event) : "";
  const label = eventLabelIn(event, lang);
  const when = `${w.period(event.period)} ${formatGameClock(event.gameClockTime)}`;
  const meta = [player || null, when, game, team ? shortTeamName(team) : null].filter(Boolean).join(" · ");
  return (
    <Tappable
      scaleTo={1}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={[label, meta, note ? w.noteFrom(note) : null, active ? w.playing : watched ? w.watched : null].filter(Boolean).join(", ")}
      onPress={onPlay}
      onLayout={onLayout}
      className={rowClass(active)}
    >
      <View style={watched && !active ? { opacity: 0.55 } : undefined}>
        <PlayFace name={player || label} photoUrl={photoUrl} size={40} ring={ring} />
        {active ? (
          <View style={{ position: "absolute", left: 0, top: 0, width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" }}>
            <PlayingBars color="#fff" />
          </View>
        ) : watched ? (
          <View style={{ position: "absolute", right: -3, bottom: -3, width: 17, height: 17, borderRadius: 9, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: 13, height: 13, borderRadius: 7, backgroundColor: colors.mutedForeground, alignItems: "center", justifyContent: "center" }}>
              <Icon name="check" size={9} strokeWidth={3} color={colors.background} />
            </View>
          </View>
        ) : null}
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className={cn("font-semibold", watched && !active && "text-muted-foreground")} style={{ fontSize: 16, lineHeight: 21 }}>
          {label}
        </Text>
        <Text variant="footnote" nums numberOfLines={1} className="mt-0.5 text-muted-foreground">
          {meta}
        </Text>
      </View>
      {note || drawings > 0 ? (
        <View className="shrink-0 flex-row items-center gap-2">
          {note ? <Icon name="note" size={15} color={colors.mutedForeground} /> : null}
          {drawings > 0 ? <Icon name="draw" size={15} color={colors.mutedForeground} /> : null}
        </View>
      ) : null}
    </Tappable>
  );
}

/**
 * A coach's own clip of a stretch of the game, read as any clip (a player
 * needn't know it isn't a play): the first person in it as the face (a real
 * frame of the clip when it names nobody), its name in bold where a play's
 * kind goes ("Klipp" without one), and one quiet line with who is in it and
 * when, as a play's ("Pedro Lelo Hök · P2 05:12"), and its game. Its labels
 * are the coach's and never shown.
 */
export function WatchCustomRow({
  title,
  people,
  when,
  face,
  frameUrl,
  game,
  note,
  drawings = 0,
  watched,
  active,
  ring,
  onPlay,
  onLayout,
}: {
  title: string;
  /** "Ali Kılıç, Sam Berg"; empty when it names nobody. */
  people: string;
  /** Where it starts: "P2" and "05:12"; null when the game can't tell. */
  when: { period: string; clock: string | null } | null;
  /** The first person in it; null when it names nobody. */
  face: { name: string; photoUrl: string | null } | null;
  /** The clip's file, for a frame when there is no face. */
  frameUrl: string;
  game?: string;
  note?: string;
  drawings?: number;
  watched: boolean;
  active: boolean;
  /** The signed-in player's colour when they are in it. */
  ring?: string | null;
  onPlay: () => void;
  onLayout?: (e: LayoutChangeEvent) => void;
}) {
  const colors = useThemeColors();
  const w = useCopy(WATCH_COPY);
  const at = when ? [when.period, when.clock].filter(Boolean).join(" ") : null;
  const meta = [people || null, at, game].filter(Boolean).join(" · ");
  return (
    <Tappable
      scaleTo={1}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={[title, meta, ring ? w.you : null, note ? w.noteFrom(note) : null, active ? w.playing : watched ? w.watched : null].filter(Boolean).join(", ")}
      onPress={onPlay}
      onLayout={onLayout}
      className={rowClass(active)}
    >
      <View style={watched && !active ? { opacity: 0.55 } : undefined}>
        {face ? (
          <PlayFace name={face.name} photoUrl={face.photoUrl} size={40} ring={ring} />
        ) : (
          <ClipFrame url={frameUrl} radius={20} style={{ width: 40, height: 40 }} />
        )}
        {active ? (
          <View style={{ position: "absolute", left: 0, top: 0, width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" }}>
            <PlayingBars color="#fff" />
          </View>
        ) : watched ? (
          <View style={{ position: "absolute", right: -3, bottom: -3, width: 17, height: 17, borderRadius: 9, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: 13, height: 13, borderRadius: 7, backgroundColor: colors.mutedForeground, alignItems: "center", justifyContent: "center" }}>
              <Icon name="check" size={9} strokeWidth={3} color={colors.background} />
            </View>
          </View>
        ) : null}
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className={cn("font-semibold", watched && !active && "text-muted-foreground")} style={{ fontSize: 16, lineHeight: 21 }}>
          {title}
        </Text>
        {meta ? (
          <Text variant="footnote" nums numberOfLines={1} className="mt-0.5 text-muted-foreground">
            {meta}
          </Text>
        ) : null}
      </View>
      {note || drawings > 0 ? (
        <View className="shrink-0 flex-row items-center gap-2">
          {note ? <Icon name="note" size={15} color={colors.mutedForeground} /> : null}
          {drawings > 0 ? <Icon name="draw" size={15} color={colors.mutedForeground} /> : null}
        </View>
      ) : null}
    </Tappable>
  );
}

/**
 * A text card's row, built like a clip's so the list reads as one: a stats
 * card names its player, then the numbers and where ("13.3 PTS · 4.7 REB ·
 * Season averages"); a plain card shows its words, then how long it shows.
 */
export function WatchTextCardRow({
  card,
  active,
  onPlay,
  onLayout,
}: {
  card: PlaylistTextCard;
  active: boolean;
  onPlay: () => void;
  onLayout?: (e: LayoutChangeEvent) => void;
}) {
  const colors = useThemeColors();
  const row = cardRowSummary(card);
  return (
    <Tappable
      scaleTo={1}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={row.label}
      onPress={onPlay}
      onLayout={onLayout}
      className={rowClass(active)}
    >
      <RowBody
        tile={
          <PlayTile
            color={null}
            playing={active}
            glyph={<Icon name={row.kind === "stats" ? "stats" : "textCard"} size={19} strokeWidth={2.25} color={colors.foreground} />}
          />
        }
        title={row.title}
        titleLines={row.kind === "text" ? 2 : 1}
        meta={row.meta}
        note={row.hasNote}
        active={active}
      />
    </Tappable>
  );
}

/** A game's team as a small disc in its colour, with its three letters (no crest: games don't link to a league team). */
function TeamDisc({ code, tint }: { code: string; tint: string }) {
  return (
    <View
      accessible={false}
      style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: tint, alignItems: "center", justifyContent: "center" }}
    >
      <Text maxFontSizeMultiplier={1} style={[displayStyle(700), { fontSize: 9, color: "#fff", letterSpacing: 0.2 }]}>
        {code}
      </Text>
    </View>
  );
}

/**
 * The heading over one game's clips in a multi-game playlist, as a
 * scoreboard names a game: the two teams as discs and short names on one
 * line ("ALVIKS vs FRYSHUSET"), then the date and the game's clips.
 */
export function WatchGroupHeader({ game }: { game: GameHeading }) {
  const known = !!(game.home && game.away);
  const date = game.date ? shortDate(game.date) : null;
  const count = `${game.count} ${game.count === 1 ? "clip" : "clips"}`;
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={[known ? `${game.home} versus ${game.away}` : game.title, date, count].filter(Boolean).join(", ")}
      className="flex-row items-center gap-2 px-4 pb-1.5 pt-5"
    >
      {known ? (
        <View className="flex-row">
          <TeamDisc code={game.homeCode} tint={game.homeTint} />
          <View style={{ marginLeft: -5 }}>
            <TeamDisc code={game.awayCode} tint={game.awayTint} />
          </View>
        </View>
      ) : null}
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.4}
        className="min-w-0 shrink text-foreground"
        style={[displayStyle(700), { fontSize: 17, letterSpacing: 0.4, textTransform: "uppercase" }]}
      >
        {known ? (
          <>
            {game.home}
            <Text className="text-muted-foreground" style={[displayStyle(700), { fontSize: 17 }]}>
              {" vs "}
            </Text>
            {game.away}
          </>
        ) : (
          game.title
        )}
      </Text>
      <Text variant="footnote" nums numberOfLines={1} className="ml-auto shrink-0 text-muted-foreground">
        {[date, count].filter(Boolean).join(" · ")}
      </Text>
    </View>
  );
}

/**
 * The playing row's highlight: rows report where they sit, and the pill
 * springs to the active one (no spring on its first appearance).
 */
export function useActivePill(activeKey: string | null) {
  const frames = useRef(new Map<string, { y: number; height: number }>());
  const y = useSharedValue(0);
  const height = useSharedValue(0);
  const opacity = useSharedValue(0);

  const place = useCallback(
    (key: string, animate: boolean) => {
      const f = frames.current.get(key);
      if (!f) return;
      if (animate && opacity.value === 1) {
        y.value = withSpring(f.y, springs.standard);
        height.value = withSpring(f.height, springs.standard);
      } else {
        y.value = f.y;
        height.value = f.height;
      }
      opacity.value = 1;
    },
    [y, height, opacity],
  );

  useEffect(() => {
    if (!activeKey) {
      opacity.value = 0;
      return;
    }
    place(activeKey, true);
  }, [activeKey, place, opacity]);

  const onRowLayout = useCallback(
    (key: string) => (e: LayoutChangeEvent) => {
      const { y: rowY, height: h } = e.nativeEvent.layout;
      frames.current.set(key, { y: rowY, height: h });
      if (key === activeKey) place(key, false);
    },
    [activeKey, place],
  );

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: y.value + 2 }],
    height: Math.max(0, height.value - 4),
  }));

  return { frames, onRowLayout, style };
}

/** The pill itself: a neutral fill, as the desktop marks the play on screen (colour is for controls). */
export function ActivePill({ style }: { style: ReturnType<typeof useActivePill>["style"] }) {
  const colors = useThemeColors();
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: 8, right: 8, top: 0, borderRadius: 14, backgroundColor: colors.fill2 }, style]}
    />
  );
}
