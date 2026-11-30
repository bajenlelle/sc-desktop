/**
 * The card under "All N watched" when the playlist holds the player's own
 * plays: a way to My highlights at the moment they've just seen themselves.
 * In the playlist's colour and the watch screen's type, so it reads as part
 * of the moment, not an ad. See how opens My highlights; Not now waves it
 * away (the rules on when it may show again are lib/highlight-nudge.ts).
 */
import { View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { rgba } from "@scoutable/shared/lib/theme-derived";
import { displayStyle } from "@/lib/fonts";
import { pressScale, timing } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme-context";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

const cardIn = FadeIn.duration(timing.fadeIn * 2).delay(400).reduceMotion(ReduceMotion.System);

export function HighlightNudge({
  clips,
  color,
  onOpen,
  onDismiss,
}: {
  /** The player's own clips in the playlist. */
  clips: number;
  color: string;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Animated.View
      entering={cardIn}
      style={{ marginHorizontal: 16, marginBottom: 8, borderRadius: 16, overflow: "hidden", backgroundColor: colors.card }}
    >
      <View style={{ backgroundColor: rgba(color, 0.16), padding: 16, gap: 12 }}>
        <View className="gap-1">
          <Text maxFontSizeMultiplier={1.3} style={[displayStyle(800), { fontSize: 22, lineHeight: 24, paddingTop: 2, textTransform: "uppercase", color: colors.foreground }]}>
            {`You're in ${clips} of these clips`}
          </Text>
          <Text variant="subheadline" className="text-muted-foreground">
            Turn them into your highlight. Free on your computer.
          </Text>
        </View>
        <View className="flex-row gap-2">
          <Tappable
            scaleTo={pressScale.button}
            accessibilityRole="button"
            onPress={onOpen}
            style={{ height: 40, paddingHorizontal: 18, borderRadius: 20, backgroundColor: colors.foreground, alignItems: "center", justifyContent: "center" }}
          >
            <Text variant="subheadline" className="font-semibold" style={{ color: colors.background }}>
              See how
            </Text>
          </Tappable>
          <Tappable
            scaleTo={pressScale.button}
            accessibilityRole="button"
            onPress={onDismiss}
            style={{ height: 40, paddingHorizontal: 18, borderRadius: 20, backgroundColor: colors.fill2, alignItems: "center", justifyContent: "center" }}
          >
            <Text variant="subheadline" className="font-medium">
              Not now
            </Text>
          </Tappable>
        </View>
      </View>
    </Animated.View>
  );
}
