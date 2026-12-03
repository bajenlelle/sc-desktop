/**
 * The one to watch next, on top of My playlists: a music app's "Jump back
 * in". The playlist's cover, large, with its name and its most common kinds
 * of play, then how far the player is and one Play button. A started
 * playlist resumes where it stopped (computeHero picks the most recently
 * watched one, else the newest new one). It takes the place of the floating
 * pill the screen used to show.
 */
import { View } from "react-native";
import type { FeedHero } from "@scoutable/shared/lib/playlist-feed";
import type { PlaylistCover } from "@scoutable/shared/lib/playlist-cover";
import { useThemeColors } from "@/lib/theme-context";
import { displayStyle } from "@/lib/fonts";
import { selectionHaptic } from "@/lib/haptics";
import { pressScale } from "@/lib/motion";
import { CoverArt } from "@/components/feed/CoverArt";
import { ProgressRing } from "@/components/watch/ProgressRing";
import { Icon } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

const PLAY = 48;

export function UpNextCard({
  hero,
  cover,
  onPlay,
}: {
  hero: Extract<FeedHero, { kind: "continue" | "start" }>;
  cover: PlaylistCover | undefined;
  onPlay: () => void;
}) {
  const colors = useThemeColors();
  const p = hero.playlist;
  const started = hero.kind === "continue";
  const status = started
    ? `${p.watchedCount} of ${p.clipCount} watched`
    : `New · ${p.clipCount} clip${p.clipCount === 1 ? "" : "s"}`;
  const label = `${started ? "Resume" : "Watch"} ${p.name}`;
  return (
    <Tappable
      scaleTo={pressScale.control}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${status}${p.sharerName ? `. From ${p.sharerName}` : ""}`}
      onPress={() => {
        selectionHaptic();
        onPlay();
      }}
      className="mx-4 mb-2 mt-1 gap-3 rounded-[16px] bg-card p-2.5"
    >
      <CoverArt tint={cover?.tint ?? colors.fill3} label={p.name} labelSize={34} radius={11} codes={cover?.codes} style={{ height: 156 }} />
      <View className="flex-row items-center gap-3 px-1 pb-0.5">
        {started ? <ProgressRing value={p.clipCount > 0 ? p.watchedCount / p.clipCount : 0} /> : null}
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1}>
            {started ? (
              <>
                <Text style={[displayStyle(800), { fontSize: 22, color: colors.foreground }]}>{p.watchedCount}</Text>
                <Text variant="subheadline" nums className="text-muted-foreground">{` of ${p.clipCount} watched`}</Text>
              </>
            ) : (
              <Text variant="headline">{status}</Text>
            )}
          </Text>
          <Text variant="footnote" numberOfLines={1} className="text-muted-foreground">
            {[p.sharerName, "Up next"].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <View
          style={{
            width: PLAY,
            height: PLAY,
            borderRadius: PLAY / 2,
            backgroundColor: colors.primary,
            alignItems: "center",
            justifyContent: "center",
            paddingLeft: 3,
          }}
        >
          <Icon name="play" size={22} color={colors.primaryForeground} />
        </View>
      </View>
    </Tappable>
  );
}
