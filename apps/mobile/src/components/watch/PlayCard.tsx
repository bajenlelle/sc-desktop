/**
 * The playing clip as a card under the footage (the web's PlayCard; TikTok's
 * caption, the NBA app's game story): the player's face, the play large in
 * the condensed face (the screen's hero), their name with "You" or "On court"
 * when it's the signed-in player's, the period and clock, the score it left
 * with the scoring side bold, the place in the playlist, and for a shot a
 * little court where the dot springs onto the spot it was taken from. A
 * sideways swipe moves through the playlist, following the finger and
 * springing back, with a selection tick when it lands.
 */
import { useEffect } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  ReduceMotion,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import type { PlayByPlayEvent } from "@scoutable/shared/types/match";
import { formatGameClock, playerName } from "@scoutable/shared/lib/events";
import { eventLabelIn } from "@scoutable/shared/lib/event-labels";
import { scoreAfter, shotSpot, type MyPart, type ShotSpot } from "@scoutable/shared/lib/watch-story";
import { displayStyle } from "@/lib/fonts";
import { springs } from "@/lib/motion";
import { selectionHaptic } from "@/lib/haptics";
import { useCopy, useLang } from "@/lib/i18n";
import { WATCH_COPY } from "@/lib/i18n/messages/watch";
import { useThemeColors } from "@/lib/theme-context";
import { ClipFrame } from "@/components/media/ClipFrame";
import { PlayFace } from "@/components/media/PlayFace";
import { Text } from "@/components/ui/Text";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** A half court, basket at the top, with the shot's spot: filled when it went in, a ring when it didn't. */
function MiniCourt({ spot, colour }: { spot: ShotSpot; colour: string }) {
  const colors = useThemeColors();
  const W = 60;
  const H = 56;
  const cx = (spot.y / 100) * W;
  const cy = (spot.x / 50) * H;
  const r = useSharedValue(0);
  const target = spot.made ? 3.8 : 3.3;
  useEffect(() => {
    r.value = 0;
    r.value = withSpring(target, springs.settle);
  }, [cx, cy, target, r]);
  const dotProps = useAnimatedProps(() => ({ r: r.value }));
  const line = colors.foreground;
  return (
    <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} accessible={false}>
      <Rect x={0.5} y={0.5} width={W - 1} height={H - 1} rx={4} fill="none" stroke={line} strokeOpacity={0.18} />
      <Rect x={W / 2 - 9.8} y={0.5} width={19.6} height={23} fill="none" stroke={line} strokeOpacity={0.18} />
      <Path d="M 3.6 0.5 L 3.6 11 A 26.8 26.8 0 0 0 56.4 11 L 56.4 0.5" fill="none" stroke={line} strokeOpacity={0.18} />
      <Circle cx={W / 2} cy={6.3} r={1.6} fill="none" stroke={line} strokeOpacity={0.45} />
      <AnimatedCircle
        cx={cx}
        cy={cy}
        animatedProps={dotProps}
        fill={spot.made ? colour : "none"}
        stroke={colour}
        strokeWidth={spot.made ? 0 : 1.6}
      />
    </Svg>
  );
}

export function PlayCard({
  event,
  photoUrl,
  part,
  colour,
  position,
  total,
  canPrev,
  canNext,
  onPrev,
  onNext,
}: {
  event: PlayByPlayEvent;
  photoUrl: string | null;
  part: MyPart | null;
  /** The signed-in player's colour. */
  colour: string | null;
  position: number;
  total: number;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  const colors = useThemeColors();
  const lang = useLang();
  const w = useCopy(WATCH_COPY);
  const reduced = useReducedMotion();
  const name = event.player ? playerName(event) : "";
  const label = eventLabelIn(event, lang);
  const score = scoreAfter(event);
  const spot = shotSpot(event);
  const mine = part === "actor";
  const accent = colour ?? colors.foreground;

  const x = useSharedValue(0);
  const swipe = Gesture.Pan()
    .enabled(!reduced)
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .onUpdate((e) => {
      const limit = (e.translationX < 0 && !canNext) || (e.translationX > 0 && !canPrev) ? 0.2 : 0.6;
      x.value = e.translationX * limit;
    })
    .onEnd((e) => {
      if (e.translationX < -60 && canNext) {
        runOnJS(selectionHaptic)();
        runOnJS(onNext)();
      } else if (e.translationX > 60 && canPrev) {
        runOnJS(selectionHaptic)();
        runOnJS(onPrev)();
      }
      x.value = withSpring(0, springs.settle);
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <GestureDetector gesture={swipe}>
      <Animated.View
        key={`${event.eventId}`}
        entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
        accessible
        accessibilityLabel={[label, name, part ? (mine ? w.you : w.onCourt) : null, `${w.period(event.period)} ${formatGameClock(event.gameClockTime)}`, w.position(position, total)]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={canPrev || canNext ? w.swipeHint : undefined}
        style={[{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 }, style]}
      >
        <PlayFace name={name || label} photoUrl={photoUrl} size={56} ring={mine ? accent : null} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[displayStyle(800), { fontSize: 30, lineHeight: 31, paddingTop: 4, textTransform: "uppercase", flexShrink: 1 }]}>
              {label}
            </Text>
            {spot ? (
              <Text variant="subheadline" nums className="text-muted-foreground">
                {w.metres(lang === "sv" ? String(spot.metres).replace(".", ",") : String(spot.metres))}
              </Text>
            ) : null}
          </View>
          {name ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={1} className="font-semibold" style={{ flexShrink: 1, fontSize: 15, lineHeight: 20 }}>
                {name}
              </Text>
              {part ? (
                <View
                  style={
                    mine
                      ? { backgroundColor: accent, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 }
                      : { borderWidth: 1, borderColor: accent, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 0 }
                  }
                >
                  <Text maxFontSizeMultiplier={1.2} style={{ fontSize: 11, lineHeight: 15, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase", color: mine ? colors.background : accent }}>
                    {mine ? w.you : w.onCourt}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
          <Text variant="subheadline" nums numberOfLines={1} className="mt-0.5 text-muted-foreground">
            {`${w.period(event.period)} · ${formatGameClock(event.gameClockTime)}`}
            {score ? (
              <>
                {"  ·  "}
                <Text variant="subheadline" nums className={score.scored === 1 ? "font-bold text-foreground" : "text-muted-foreground"}>
                  {score.home}
                </Text>
                –
                <Text variant="subheadline" nums className={score.scored === 2 ? "font-bold text-foreground" : "text-muted-foreground"}>
                  {score.away}
                </Text>
              </>
            ) : null}
            {`  ·  ${w.position(position, total)}`}
          </Text>
        </View>
        {spot ? <MiniCourt spot={spot} colour={mine ? accent : colors.foreground} /> : null}
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * A coach's own clip as the card under the footage, built like the play's:
 * the first person in it (a frame of the clip when it names nobody), its
 * title large where a play's kind goes (its name, else "Klipp"), who is in it
 * with "You" when the signed-in player is, and the period, clock and its place
 * in the playlist as a play's card says them. Its labels are the coach's and
 * never shown.
 */
export function CustomClipCard({
  clipKey,
  title,
  people,
  when,
  face,
  frameUrl,
  mine,
  colour,
  position,
  total,
  canPrev,
  canNext,
  onPrev,
  onNext,
}: {
  clipKey: string;
  title: string;
  people: string;
  /** Where it starts: "P2" and "05:12"; null when the game can't tell. */
  when: { period: string; clock: string | null } | null;
  face: { name: string; photoUrl: string | null } | null;
  frameUrl: string;
  mine: boolean;
  /** The signed-in player's colour. */
  colour: string | null;
  position: number;
  total: number;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  const colors = useThemeColors();
  const w = useCopy(WATCH_COPY);
  const reduced = useReducedMotion();
  const accent = colour ?? colors.foreground;
  const at = when ? [when.period, when.clock].filter(Boolean).join(" · ") : null;
  const meta = [at, w.position(position, total)].filter(Boolean).join("  ·  ");

  const x = useSharedValue(0);
  const swipe = Gesture.Pan()
    .enabled(!reduced)
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .onUpdate((e) => {
      const limit = (e.translationX < 0 && !canNext) || (e.translationX > 0 && !canPrev) ? 0.2 : 0.6;
      x.value = e.translationX * limit;
    })
    .onEnd((e) => {
      if (e.translationX < -60 && canNext) {
        runOnJS(selectionHaptic)();
        runOnJS(onNext)();
      } else if (e.translationX > 60 && canPrev) {
        runOnJS(selectionHaptic)();
        runOnJS(onPrev)();
      }
      x.value = withSpring(0, springs.settle);
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <GestureDetector gesture={swipe}>
      <Animated.View
        key={clipKey}
        entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
        accessible
        accessibilityLabel={[title, people || null, mine ? w.you : null, at, w.position(position, total)].filter(Boolean).join(", ")}
        accessibilityHint={canPrev || canNext ? w.swipeHint : undefined}
        style={[{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 }, style]}
      >
        {face ? (
          <PlayFace name={face.name} photoUrl={face.photoUrl} size={56} ring={mine ? accent : null} />
        ) : (
          <ClipFrame url={frameUrl} radius={28} style={{ width: 56, height: 56 }} />
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[displayStyle(800), { fontSize: 30, lineHeight: 31, paddingTop: 4, textTransform: "uppercase" }]}>
            {title}
          </Text>
          {people || mine ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {people ? (
                <Text numberOfLines={1} className="font-semibold" style={{ flexShrink: 1, fontSize: 15, lineHeight: 20 }}>
                  {people}
                </Text>
              ) : null}
              {mine ? (
                <View style={{ backgroundColor: accent, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 }}>
                  <Text maxFontSizeMultiplier={1.2} style={{ fontSize: 11, lineHeight: 15, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase", color: colors.background }}>
                    {w.you}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
          <Text variant="subheadline" nums numberOfLines={1} className="mt-0.5 text-muted-foreground">
            {meta}
          </Text>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}
