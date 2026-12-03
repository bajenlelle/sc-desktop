/**
 * A finished highlight, playing: a muted 9:16 loop in a phone-shaped card, the
 * thing the My highlights screen promises shown rather than described.
 *
 * The poster is drawn first and stays under the video, so a slow network, a
 * failed load or Reduce Motion (poster only, no loop) still shows the reel.
 * The loop plays only while the screen is in front and the app is active: the
 * drawer keeps this screen mounted under the watch screen and the settings
 * sheet. Muted and mixed with other audio, so it never stops the player's music.
 */
import { useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEventListener } from "expo";
import { useIsFocused } from "expo-router";
import Animated, { FadeIn, ReduceMotion, useReducedMotion } from "react-native-reanimated";
import { timing } from "@/lib/motion";

const fadeIn = FadeIn.duration(timing.fadeIn * 2).reduceMotion(ReduceMotion.System);

export function ReelLoop({
  videoUrl,
  posterUrl,
  width,
  accessibilityLabel,
}: {
  videoUrl: string;
  posterUrl: string;
  width: number;
  accessibilityLabel: string;
}) {
  const reduceMotion = useReducedMotion();
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === "active");
  const [playing, setPlaying] = useState(false);
  const height = Math.round((width * 16) / 9);

  // Native events can arrive after useVideoPlayer released the player on
  // unmount (see use-clip-queue.ts); every path that touches it checks this.
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setActive(s === "active"));
    return () => sub.remove();
  }, []);

  const player = useVideoPlayer(reduceMotion ? null : videoUrl, (p) => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = "mixWithOthers";
    p.showNowPlayingNotification = false;
    p.staysActiveInBackground = false;
  });

  const shouldPlay = !reduceMotion && focused && active;
  useEffect(() => {
    if (!isMountedRef.current) return;
    if (shouldPlay) player.play();
    else player.pause();
  }, [player, shouldPlay]);

  // The video covers the poster only once a frame is on screen.
  useEventListener(player, "playingChange", ({ isPlaying }) => {
    if (isMountedRef.current && isPlaying) setPlaying(true);
  });

  const radius = Math.round(width * 0.11);
  // The shadow sits on an outer view: iOS clips a shadow drawn by a view that clips its own children.
  return (
    <View style={[styles.shadow, { width, height, borderRadius: radius }]}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        style={[styles.card, { borderRadius: radius }]}
      >
        <Image
          source={{ uri: posterUrl }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          accessibilityIgnoresInvertColors
        />
        {!reduceMotion && playing ? (
          <Animated.View entering={fadeIn} style={StyleSheet.absoluteFill} pointerEvents="none">
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              nativeControls={false}
              allowsPictureInPicture={false}
              allowsVideoFrameAnalysis={false}
            />
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: "hidden",
    backgroundColor: "#000",
  },
  shadow: {
    alignSelf: "center",
    backgroundColor: "#000",
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 10,
  },
});
