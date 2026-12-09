/**
 * After the last clip: the next playlist to watch, as YouTube's and Netflix's
 * up-next card. Its real frame, its name and who sent it, a countdown ring
 * that plays it after five seconds (players only; a coach checking a list
 * isn't carried off), "Play now", and "Stay here", which cancels. Under
 * Reduce Motion the countdown still runs, the ring just doesn't animate.
 */
import { useEffect, useState } from "react";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import type { FeedPlaylist } from "@scoutable/shared/lib/playlist-feed";
import { titleStyle } from "@/lib/fonts";
import { useCopy } from "@/lib/i18n";
import { WATCH_COPY } from "@/lib/i18n/messages/watch";
import { useThemeColors } from "@/lib/theme-context";
import { ClipFrame } from "@/components/media/ClipFrame";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";

const SECONDS = 5;

export function NextPlaylistCard({
  playlist,
  autoplay,
  onPlay,
  onStay,
}: {
  playlist: FeedPlaylist;
  autoplay: boolean;
  onPlay: () => void;
  onStay: () => void;
}) {
  const colors = useThemeColors();
  const w = useCopy(WATCH_COPY);
  const [left, setLeft] = useState(SECONDS);
  useEffect(() => {
    if (!autoplay) return;
    if (left <= 0) {
      onPlay();
      return;
    }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [autoplay, left, onPlay]);
  const r = 15;
  const c = 2 * Math.PI * r;
  return (
    <View className="mx-4 mb-3 mt-1 gap-3 border-b border-separator pb-4" accessibilityLiveRegion="polite">
      <View className="flex-row items-center justify-between">
        <Text variant="subheadline" className="font-semibold text-muted-foreground">
          {w.upNext}
        </Text>
        {autoplay ? (
          <View className="flex-row items-center gap-2">
            <Text variant="footnote" nums className="text-muted-foreground">
              {w.playsIn(left)}
            </Text>
            <Svg width={34} height={34} style={{ transform: [{ rotate: "-90deg" }] }}>
              <Circle cx={17} cy={17} r={r} stroke={colors.fill3} strokeWidth={3} fill="none" />
              <Circle cx={17} cy={17} r={r} stroke={colors.foreground} strokeWidth={3} fill="none" strokeLinecap="round" strokeDasharray={`${((SECONDS - left) / SECONDS) * c} ${c}`} />
            </Svg>
          </View>
        ) : null}
      </View>
      <View className="flex-row items-center gap-3.5">
        <ClipFrame url={playlist.posterClipUrl} radius={10} style={{ width: 120, height: 68 }} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={2} style={titleStyle(19)}>
            {playlist.name}
          </Text>
          {playlist.sharerName ? (
            <Text variant="subheadline" numberOfLines={1} className="text-muted-foreground">
              {playlist.sharerName}
            </Text>
          ) : null}
        </View>
      </View>
      <View className="flex-row gap-3">
        <View className="flex-1">
          <Button variant="secondary" onPress={onStay}>
            {w.stay}
          </Button>
        </View>
        <View className="flex-1">
          <Button onPress={onPlay}>{w.playNext}</Button>
        </View>
      </View>
    </View>
  );
}
