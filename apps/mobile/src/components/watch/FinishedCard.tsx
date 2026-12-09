/**
 * The moment a playlist is watched to the end: a card above the list with the
 * ring closed around a check, springing in once, and one line. Shown only
 * when the last clip is watched during this visit (never on opening a
 * playlist already finished), with a success tap fired by the screen. No
 * confetti: the goal is the coach's playlist, and the card says it's done.
 * Under Reduce Motion it fades in without the spring.
 */
import { copyOf } from "@/lib/i18n";
import { WATCH_COPY } from "@/lib/i18n/messages/watch";
import { useEffect } from "react";
import { View } from "react-native";
import Animated, { FadeIn, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { displayStyle } from "@/lib/fonts";
import { springs, timing } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme-context";
import { Icon } from "@/components/ui/Icon";
import { Text } from "@/components/ui/Text";

const RING = 64;
const cardIn = FadeIn.duration(timing.fadeIn * 2).reduceMotion(ReduceMotion.System);

export function FinishedCard({ total, color }: { total: number; color: string }) {
  const colors = useThemeColors();
  const scale = useSharedValue(0.6);
  useEffect(() => {
    scale.value = withSpring(1, springs.settle);
  }, [scale]);
  const ringStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View
      entering={cardIn}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={`All ${total} watched. You've seen every clip in this playlist.`}
      style={{ marginHorizontal: 16, marginTop: 4, marginBottom: 8, borderRadius: 16, overflow: "hidden", backgroundColor: colors.card }}
    >
      <View style={{ backgroundColor: colors.fill1, paddingVertical: 18, paddingHorizontal: 16, alignItems: "center", gap: 8 }}>
        <Animated.View
          style={[
            {
              width: RING,
              height: RING,
              borderRadius: RING / 2,
              borderWidth: 4,
              borderColor: colors.foreground,
              alignItems: "center",
              justifyContent: "center",
            },
            ringStyle,
          ]}
        >
          <Icon name="check" size={28} color={colors.foreground} />
        </Animated.View>
        <Text maxFontSizeMultiplier={1.3} style={[displayStyle(800), { fontSize: 28, lineHeight: 30, textTransform: "uppercase", color: colors.foreground }]}>
          {copyOf(WATCH_COPY).allWatched(total)}
        </Text>
        <Text variant="subheadline" className="text-center text-muted-foreground">
          {copyOf(WATCH_COPY).allWatchedBody}
        </Text>
      </View>
    </Animated.View>
  );
}
