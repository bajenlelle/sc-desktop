/**
 * The player as a trading card (the web's PlayerCard): their league portrait,
 * a cut-out on white, with their number huge over it in a faint tint of the
 * team colour, and at the foot a long, eased scrim in a deepened team colour
 * with the name in the condensed face (the screen's hero), the crest, the team
 * and the league. Dragging tilts it in 3D with a sheen that follows
 * the finger, and it springs back flat on release (the one playful touch on
 * the screen; still under Reduce Motion).
 */
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { displayStyle } from "@/lib/fonts";
import { springs } from "@/lib/motion";
import { Text } from "@/components/ui/Text";
import { lightTint } from "@/lib/format-lang";
import { rgba } from "@scoutable/shared/lib/theme-derived";

/** Smoothstep from clear to 0.94, eleven stops: no visible line where the scrim reaches its colour. */
const SCRIM_STOPS: [number, number][] = Array.from({ length: 11 }, (_, i) => {
  const t = i / 10;
  return [t, Math.round(t * t * (3 - 2 * t) * 0.94 * 1000) / 1000];
});

/** A hex colour mixed toward black by `amount` (0–1). */
function deepen(hex: string, amount: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  const k = 1 - amount;
  const r = Math.round(((n >> 16) & 255) * k);
  const g = Math.round(((n >> 8) & 255) * k);
  const b = Math.round((n & 255) * k);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export function PlayerCard({
  name,
  number,
  photoUrl,
  tint,
  meta,
  crestUrl,
  accessibilityLabel,
}: {
  name: string;
  number: string | null;
  photoUrl: string | null;
  tint: string;
  meta: string;
  crestUrl: string | null;
  accessibilityLabel: string;
}) {
  const reduced = useReducedMotion();
  const [broken, setBroken] = useState(false);
  const showPhoto = !!photoUrl && !broken;
  const words = name.trim().split(/\s+/);
  const family = words.length > 1 ? words[words.length - 1] : name;
  const first = words.length > 1 ? words.slice(0, -1).join(" ") : "";

  const rx = useSharedValue(0);
  const ry = useSharedValue(0);
  const glare = useSharedValue(0);
  const size = useSharedValue({ w: 1, h: 1 });

  // Sideways drags tilt it; a vertical move fails the gesture at once so the page scrolls as usual.
  const pan = Gesture.Pan()
    .enabled(!reduced)
    .minDistance(0)
    .failOffsetY([-10, 10])
    .onBegin((e) => {
      const px = e.x / size.value.w - 0.5;
      const py = e.y / size.value.h - 0.5;
      ry.value = withSpring(px * 10, springs.snappy);
      rx.value = withSpring(-py * 10, springs.snappy);
      glare.value = withSpring(1, springs.standard);
    })
    .onUpdate((e) => {
      const px = Math.max(-0.5, Math.min(0.5, e.x / size.value.w - 0.5));
      const py = Math.max(-0.5, Math.min(0.5, e.y / size.value.h - 0.5));
      ry.value = px * 10;
      rx.value = -py * 10;
    })
    .onFinalize(() => {
      rx.value = withSpring(0, springs.settle);
      ry.value = withSpring(0, springs.settle);
      glare.value = withSpring(0, springs.standard);
    });

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ perspective: 900 }, { rotateX: `${rx.value}deg` }, { rotateY: `${ry.value}deg` }],
  }));
  const sheenStyle = useAnimatedStyle(() => ({
    opacity: glare.value * 0.55,
    transform: [{ translateX: ry.value * 14 }, { translateY: -rx.value * 14 }],
  }));

  // The team colour a third of the way to black: still theirs, but quieter than the raw tint, and white reads on it.
  const plate = deepen(tint, 0.32);
  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        accessible
        accessibilityLabel={accessibilityLabel}
        onLayout={(e) => {
          size.value = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
        }}
        style={[styles.card, { aspectRatio: showPhoto ? 4 / 5 : 5 / 4 }, cardStyle]}
      >
        {showPhoto ? (
          // Multiplied so the cut-out's white melts into the card and the number behind shows through.
          <Image
            source={{ uri: photoUrl! }}
            onError={() => setBroken(true)}
            contentFit="contain"
            contentPosition="bottom"
            style={styles.photo}
            transition={250}
          />
        ) : null}
        {/* Over the portrait at 16 %: on its white it reads as the web's light tint, on the player a faint wash (the web multiplies; RN's image can't). */}
        {number ? (
          <Text
            pointerEvents="none"
            maxFontSizeMultiplier={1}
            style={[
              displayStyle(800),
              styles.number,
              showPhoto ? { top: "-8%", right: "-2%", fontSize: 300, lineHeight: 300 } : { top: "-2%", left: 0, right: 0, textAlign: "center", fontSize: 160, lineHeight: 160 },
              showPhoto ? { color: rgba(tint, 0.16) } : { color: lightTint(tint, 0.22) },
            ]}
          >
            {number}
          </Text>
        ) : null}
        {showPhoto ? (
          // A long, eased scrim from clear to a deepened team colour over the lower half of the portrait, so the name
          // reads without a hard block. Many stops along a smoothstep curve: a straight alpha ramp shows a visible line
          // where it reaches full colour.
          <View pointerEvents="none" style={styles.scrim}>
            <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 10 10">
              <Defs>
                <LinearGradient id="plateFade" x1="0" y1="0" x2="0" y2="1">
                  {SCRIM_STOPS.map(([at, alpha]) => (
                    <Stop key={at} offset={at} stopColor={plate} stopOpacity={alpha} />
                  ))}
                </LinearGradient>
              </Defs>
              <Rect width="10" height="10" fill="url(#plateFade)" />
            </Svg>
          </View>
        ) : null}
        <View style={[styles.plate, showPhoto ? null : { backgroundColor: plate, height: "46%" }]}>
          {first ? (
            <Text maxFontSizeMultiplier={1.2} numberOfLines={1} style={[displayStyle(700), styles.first]}>
              {first}
            </Text>
          ) : null}
          <Text maxFontSizeMultiplier={1.2} numberOfLines={1} adjustsFontSizeToFit style={[displayStyle(800), styles.family]}>
            {family}
          </Text>
          {meta ? (
            <View style={styles.metaRow}>
              {crestUrl ? <Image source={{ uri: crestUrl }} style={styles.crest} contentFit="contain" /> : null}
              <Text variant="footnote" numberOfLines={1} style={{ color: "rgba(255,255,255,0.9)", flexShrink: 1 }}>
                {meta}
              </Text>
            </View>
          ) : null}
        </View>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, sheenStyle]}>
          <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
            <Defs>
              <LinearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0.25" stopColor="#fff" stopOpacity={0} />
                <Stop offset="0.5" stopColor="#fff" stopOpacity={0.7} />
                <Stop offset="0.75" stopColor="#fff" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect x="-50" y="-50" width="200" height="200" fill="url(#sheen)" />
          </Svg>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    borderRadius: 22,
    overflow: "hidden",
    backgroundColor: "#ffffff",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
  },
  number: { position: "absolute", fontVariant: ["tabular-nums"] },
  photo: { position: "absolute", left: "3%", right: "3%", top: "4%", bottom: 0 },
  plate: { position: "absolute", left: 0, right: 0, bottom: 0, justifyContent: "flex-end", paddingHorizontal: 20, paddingBottom: 18 },
  scrim: { position: "absolute", left: 0, right: 0, bottom: 0, height: "52%" },
  first: { color: "rgba(255,255,255,0.88)", fontSize: 22, lineHeight: 22, paddingTop: 4, textTransform: "uppercase" },
  family: { color: "#ffffff", fontSize: 46, lineHeight: 44, paddingTop: 6, textTransform: "uppercase" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  crest: { width: 20, height: 20, borderRadius: 10, backgroundColor: "#ffffff" },
});
