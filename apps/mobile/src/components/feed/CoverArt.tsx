/**
 * A playlist's or a report's cover, the way a music app gives every album
 * its art: the team's colour deepening to near-black, a court's centre line
 * and circle faint over it (the watch screen's WatchCover, in small), and
 * big condensed type. Built from data (lib/playlist-cover.ts for playlists,
 * teamTint for reports), so a row, the Up next card and the watch screen's
 * header all wear the same colour. Decorative: rows say it all in words.
 */
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Rect, Stop } from "react-native-svg";
import { coverCodeLabel } from "@scoutable/shared/lib/playlist-cover";
import { displayStyle } from "@/lib/fonts";
import { Text } from "@/components/ui/Text";

export function CoverArt({
  tint,
  label,
  labelSize = 30,
  codes,
  radius = 10,
  style,
}: {
  tint: string;
  /** The big condensed word at the bottom left ("HAM", a team name), or nothing. */
  label?: string | null;
  labelSize?: number;
  /** The kinds of play, as small chips at the top left ("3PT ×4"). */
  codes?: { label: string; n: number }[];
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ borderRadius: radius, overflow: "hidden", backgroundColor: tint }, style]} accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg style={StyleSheet.absoluteFill} viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
        <Defs>
          <LinearGradient id="deepen" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#000" stopOpacity={0} />
            <Stop offset="0.6" stopColor="#000" stopOpacity={0.4} />
            <Stop offset="1" stopColor="#000" stopOpacity={0.75} />
          </LinearGradient>
        </Defs>
        <Rect width="100" height="100" fill="url(#deepen)" />
        <Line x1="50" y1="-20" x2="50" y2="120" stroke="#fff" strokeOpacity={0.14} strokeWidth={1.2} />
        <Circle cx="50" cy="50" r="17" stroke="#fff" strokeOpacity={0.14} strokeWidth={1.2} fill="none" />
      </Svg>
      {codes && codes.length > 0 ? (
        <View style={styles.codes}>
          {codes.map((c) => (
            <View key={c.label} style={styles.code}>
              <Text maxFontSizeMultiplier={1} style={[displayStyle(700), { fontSize: 12, letterSpacing: 0.4, color: "#fff" }]}>
                {coverCodeLabel(c)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {label ? (
        <Text
          numberOfLines={2}
          maxFontSizeMultiplier={1}
          style={[
            displayStyle(800),
            styles.label,
            { fontSize: labelSize, lineHeight: labelSize * 0.95, left: labelSize * 0.25, bottom: labelSize * 0.2 },
          ]}
        >
          {label}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  codes: { position: "absolute", left: 10, top: 10, right: 10, flexDirection: "row", flexWrap: "wrap", gap: 4 },
  code: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: "rgba(0,0,0,0.32)" },
  label: { position: "absolute", right: 8, color: "#fff", textTransform: "uppercase" },
});
