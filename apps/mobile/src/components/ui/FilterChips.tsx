/**
 * A row of filter chips, as a music app's library puts them over its list:
 * one is on, tapping another switches to it (tapping the one that's on goes
 * back to the first, "All"). Each can carry a count. Scrolls sideways when
 * the words don't fit (large text); a selection tick on change.
 */
import { ScrollView, View } from "react-native";
import { selectionHaptic } from "@/lib/haptics";
import { pressScale } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme-context";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

export interface Chip<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export function FilterChips<T extends string>({
  chips,
  value,
  onChange,
  accessibilityLabel,
}: {
  chips: Chip<T>[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}) {
  const colors = useThemeColors();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      contentContainerClassName="gap-2 px-4"
    >
      {chips.map((c, i) => {
        const on = c.value === value;
        return (
          <Tappable
            key={c.value}
            scaleTo={pressScale.tab}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={c.count !== undefined ? `${c.label}, ${c.count}` : c.label}
            onPress={() => {
              const next = on && i > 0 ? chips[0].value : c.value;
              if (next === value) return;
              selectionHaptic();
              onChange(next);
            }}
            style={{
              height: 34,
              paddingHorizontal: 14,
              borderRadius: 17,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              backgroundColor: on ? colors.foreground : colors.fill2,
            }}
          >
            <Text variant="subheadline" maxFontSizeMultiplier={1.4} className="font-medium" style={{ color: on ? colors.background : colors.foreground }}>
              {c.label}
            </Text>
            {c.count !== undefined && c.count > 0 && i > 0 ? (
              <View>
                <Text variant="footnote" nums maxFontSizeMultiplier={1.4} style={{ color: on ? colors.background : colors.mutedForeground, opacity: on ? 0.7 : 1 }}>
                  {c.count}
                </Text>
              </View>
            ) : null}
          </Tappable>
        );
      })}
    </ScrollView>
  );
}
