/**
 * The top of a scouting report on the phone. Its picture is the scouted
 * team's crest. No wash of their colour: in this app a team colour means
 * "you". "Scoutingrapport" and the game's time sit beside the crest as plain
 * small text. The team's name below is the screen's one hero (the display
 * face), then one meta line and the coach's summary. Last comes how much is
 * watched (a ring and the count) with the screen's one action: an ink Play
 * or Resume circle that starts where the reader stopped.
 */
import type { ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { useLargeText } from "@/lib/a11y";
import { displayStyle } from "@/lib/fonts";
import { selectionHaptic } from "@/lib/haptics";
import { pressScale } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme-context";
import { TeamCrest } from "@/components/TeamCrest";
import { ProgressRing } from "@/components/watch/ProgressRing";
import { Icon } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

const PLAY = 56;

export function ReportHeader({
  name,
  crest,
  kicker,
  meta,
  watched,
  total,
  watchedLabel,
  watchedTail,
  action,
  actionLabel,
  onAction,
  onTitleLayout,
  children,
}: {
  name: string;
  crest: string | null;
  /** "Scoutingrapport · I morgon 15:00". */
  kicker: string;
  meta: string;
  watched: number;
  total: number;
  /** "5 av 16 sedda", for screen readers. */
  watchedLabel: string;
  /** " / 16 sedda", after the big count. */
  watchedTail: string;
  /** null when there is nothing to play. */
  action: "play" | "resume" | null;
  actionLabel: string;
  onAction: () => void;
  /** Where the big title ends: the bar's small title comes in past it. */
  onTitleLayout?: (bottom: number) => void;
  /** Under the meta line (the coach's summary). */
  children?: ReactNode;
}) {
  const colors = useThemeColors();
  const large = useLargeText();
  return (
    <View className="px-4 pb-4 pt-3">
      <View className="flex-row items-center gap-3">
        <TeamCrest team={{ name, logoUrl: crest }} size={56} />
        <Text variant="subheadline" nums numberOfLines={large ? 3 : 2} className="min-w-0 flex-1 text-muted-foreground">
          {kicker}
        </Text>
      </View>

      <View onLayout={(e: LayoutChangeEvent) => onTitleLayout?.(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}>
        <Text
          accessibilityRole="header"
          numberOfLines={3}
          maxFontSizeMultiplier={1.3}
          style={[displayStyle(800), { fontSize: 40, lineHeight: 40, paddingTop: 14, textTransform: "uppercase", color: colors.foreground }]}
        >
          {name}
        </Text>
      </View>
      {meta ? (
        <Text variant="subheadline" nums numberOfLines={large ? 2 : 1} className="mt-0.5 text-muted-foreground">
          {meta}
        </Text>
      ) : null}
      {children}

      <View className="mt-4 flex-row items-center justify-between gap-3">
        {total > 0 ? (
          <View accessible accessibilityLabel={watchedLabel} className="min-w-0 shrink flex-row items-center gap-2.5">
            <ProgressRing value={watched / total} />
            <Text numberOfLines={1} className="shrink">
              <Text nums style={[displayStyle(800), { fontSize: 24, color: colors.foreground }]}>
                {watched}
              </Text>
              <Text variant="subheadline" nums className="text-muted-foreground">
                {watchedTail}
              </Text>
            </Text>
          </View>
        ) : (
          <View />
        )}
        {action ? (
          <Tappable
            scaleTo={pressScale.button}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            onPress={() => {
              selectionHaptic();
              onAction();
            }}
            style={{
              width: PLAY,
              height: PLAY,
              borderRadius: PLAY / 2,
              backgroundColor: colors.foreground,
              alignItems: "center",
              justifyContent: "center",
              paddingLeft: 3,
            }}
          >
            <Icon name="play" size={24} color={colors.background} />
          </Tappable>
        ) : null}
      </View>
    </View>
  );
}
