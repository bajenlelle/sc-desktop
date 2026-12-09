/**
 * Two large, tappable choices (who you are), the web's ChoiceTiles after
 * Airbnb's hosting flow: a picture of what you get above the title, the
 * chosen one outlined in ink (2 pt, no fill) rather than tinted. And the
 * pictures themselves, drawn with the app's own parts instead of an icon
 * (the web's RolePicture): a player sees a stat line and a form chart, a
 * coach sees clips. Never a person.
 */
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { displayStyle } from "@/lib/fonts";
import { selectionHaptic } from "@/lib/haptics";
import { useThemeColors } from "@/lib/theme-context";

const PICTURE_H = 92;
const RADIUS = 14;

export interface ChoiceOption<T extends string> {
  value: T;
  title: string;
  hint: string;
  picture?: ReactNode;
}

export function ChoiceTiles<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T | null;
  onChange: (v: T) => void;
  options: ChoiceOption<T>[];
}) {
  const colors = useThemeColors();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} className="flex-row gap-3">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <Tappable
            key={o.value}
            scaleTo={0.98}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`${o.title}. ${o.hint}`}
            onPress={() => {
              if (!on) selectionHaptic();
              onChange(o.value);
            }}
            className={({ pressed }) => (pressed && !on ? "flex-1 bg-fill-1" : "flex-1")}
            style={{ borderRadius: RADIUS, overflow: "hidden" }}
          >
            {o.picture ? (
              <View style={{ height: PICTURE_H, justifyContent: "flex-end", paddingHorizontal: 14, paddingTop: 14 }}>{o.picture}</View>
            ) : null}
            <View style={{ paddingHorizontal: 14, paddingBottom: 14, paddingTop: o.picture ? 12 : 14, gap: 2 }}>
              <Text className="font-semibold" style={{ fontSize: 16, lineHeight: 20 }}>
                {o.title}
              </Text>
              <Text variant="callout" className="text-muted-foreground">
                {o.hint}
              </Text>
            </View>
            {/* The outline sits over the tile, so choosing doesn't shift it. */}
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  borderRadius: RADIUS,
                  borderWidth: on ? 2 : StyleSheet.hairlineWidth * 2,
                  borderColor: on ? colors.foreground : colors.separatorStrong,
                },
              ]}
            />
          </Tappable>
        );
      })}
    </View>
  );
}

/** A player's picture: a big points figure and the last five games as bars, the latest in ink. */
function PlayerPicture({ pts }: { pts: string }) {
  const bars = [9, 14, 7, 16, 24];
  return (
    <View className="flex-row items-end justify-between gap-3">
      <View className="flex-row items-baseline gap-1">
        <Text style={[displayStyle(800), { fontSize: 44, lineHeight: 44, fontVariant: ["tabular-nums"] }]}>24</Text>
        <Text className="font-semibold text-muted-foreground" style={{ fontSize: 12, letterSpacing: 0.6 }}>
          {pts}
        </Text>
      </View>
      <View className="flex-row items-end" style={{ height: 44, gap: 3 }}>
        {bars.map((b, i) => (
          <View
            key={i}
            className={i === bars.length - 1 ? "rounded-full bg-foreground" : "rounded-full bg-fill-4"}
            style={{ width: 5, height: (b / 24) * 44 }}
          />
        ))}
      </View>
    </View>
  );
}

/** Clip rows as the playlists draw them: a frame with a play mark, the play and its clock. */
export function ClipRowsPicture({ clips }: { clips: readonly { play: string; time: string }[] }) {
  const colors = useThemeColors();
  return (
    <View style={{ gap: 6 }}>
      {clips.map((clip) => (
        <View key={clip.play} className="flex-row items-center gap-2">
          <View className="items-center justify-center bg-fill-3" style={{ width: 38, height: 24, borderRadius: 5 }}>
            <Icon name="play" size={10} color={colors.foreground} />
          </View>
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="font-semibold" style={{ fontSize: 12, lineHeight: 15 }}>
              {clip.play}
            </Text>
            <Text nums className="text-muted-foreground" style={{ fontSize: 10, lineHeight: 13 }}>
              {clip.time}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

export function RolePicture({
  role,
  pts,
  clips,
}: {
  role: "player" | "coach";
  pts: string;
  clips: readonly { play: string; time: string }[];
}) {
  return role === "player" ? <PlayerPicture pts={pts} /> : <ClipRowsPicture clips={clips} />;
}
