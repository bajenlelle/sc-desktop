/**
 * The playlist as Instagram Stories' segmented bar along the top of the
 * footage: one segment per clip, watched ones filled, the playing one
 * filling with playback, the signed-in player's own plays in their colour.
 * Past 36 items it becomes one line with a mark per clip (storyBarMode:
 * thinner segments stop reading as steps). Decorative: the list says it all.
 */
import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { VideoPlayer } from "expo-video";
import { storyBarMode } from "@scoutable/shared/lib/watch-story";
import { usePlaybackFollow } from "@/components/player/ClipScrubber";

export interface StorySegment {
  key: string;
  watched: boolean;
  mine: boolean;
}

function Filling({ player, duration, colour }: { player: VideoPlayer; duration: number; colour: string }) {
  const never = useRef(null);
  const { progress } = usePlaybackFollow(player, Math.max(0.001, duration), never);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.value }] }));
  return <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colour, transformOrigin: "left" }, style]} />;
}

export function StoryBar({
  segments,
  activeKey,
  player,
  duration,
  mineColour,
}: {
  segments: StorySegment[];
  activeKey: string | null;
  player: VideoPlayer;
  /** The playing clip's length, null for a card or while it loads. */
  duration: number | null;
  /** The signed-in player's colour, for their own plays. */
  mineColour: string | null;
}) {
  if (segments.length === 0) return null;
  const mode = storyBarMode(segments.length);
  const activeIndex = activeKey ? segments.findIndex((s) => s.key === activeKey) : -1;
  if (mode === "line") {
    const done = segments.filter((s) => s.watched).length / segments.length;
    return (
      <View pointerEvents="none" accessible={false} style={styles.wrap}>
        <View style={[styles.track, { flex: 1 }]}>
          <View style={{ width: `${Math.round(done * 100)}%`, height: "100%", backgroundColor: "rgba(255,255,255,0.9)" }} />
          {activeIndex >= 0 ? (
            <View style={{ position: "absolute", top: -2, bottom: -2, width: 3, borderRadius: 2, left: `${(activeIndex / segments.length) * 100}%`, backgroundColor: "#fff" }} />
          ) : null}
        </View>
      </View>
    );
  }
  return (
    <View pointerEvents="none" accessible={false} style={styles.wrap}>
      {segments.map((s, i) => {
        const colour = s.mine && mineColour ? mineColour : "rgba(255,255,255,0.92)";
        const active = i === activeIndex;
        return (
          <View key={s.key} style={[styles.track, { flex: 1 }]}>
            {active && duration ? (
              <Filling player={player} duration={duration} colour={colour} />
            ) : s.watched || active ? (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colour, opacity: s.watched ? 1 : 0.6 }]} />
            ) : s.mine && mineColour ? (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: mineColour, opacity: 0.4 }]} />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 8, right: 8, top: 8, height: 3, flexDirection: "row", gap: 3 },
  track: { height: 3, borderRadius: 1.5, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.3)" },
});
