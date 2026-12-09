/**
 * The one to watch next, the hero on top of the playlists: a real frame from
 * its first clip, wide (16:9, 16 pt corners), with how far the player is as a
 * bar along its foot; under it the name as a title, one line (how much is
 * watched, who sent it) and one ink Play button. A started playlist resumes
 * where it stopped (computeHero picks the most recently watched one, else the
 * newest new one). Spotify's "Jump back in", Netflix's continue row.
 */
import { View } from "react-native";
import type { FeedHero } from "@scoutable/shared/lib/playlist-feed";
import { useThemeColors } from "@/lib/theme-context";
import { titleStyle } from "@/lib/fonts";
import { selectionHaptic } from "@/lib/haptics";
import { pressScale } from "@/lib/motion";
import { useCopy } from "@/lib/i18n";
import { PLAYLISTS_COPY } from "@/lib/i18n/messages/playlists";
import { ClipFrame } from "@/components/media/ClipFrame";
import { Icon } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

const PLAY = 52;

export function UpNextCard({ hero, onPlay }: { hero: Extract<FeedHero, { kind: "continue" | "start" }>; onPlay: () => void }) {
  const colors = useThemeColors();
  const t = useCopy(PLAYLISTS_COPY);
  const p = hero.playlist;
  const started = hero.kind === "continue";
  const progress = p.clipCount > 0 ? p.watchedCount / p.clipCount : 0;
  const status = started ? t.ofWatched(p.watchedCount, p.clipCount) : [t.newLabel, t.clips(p.clipCount)].join(" · ");
  const meta = [status, p.sharerName].filter(Boolean).join(" · ");
  return (
    <Tappable
      scaleTo={pressScale.control}
      accessibilityRole="button"
      accessibilityLabel={`${t.upNext}: ${p.name}. ${meta}`}
      accessibilityHint={started ? t.resumeHint : undefined}
      onPress={() => {
        selectionHaptic();
        onPlay();
      }}
      className="mx-4 mb-4 mt-1 gap-3"
    >
      <ClipFrame url={p.posterClipUrl} radius={16} style={{ width: "100%", aspectRatio: 16 / 9 }}>
        <View style={{ position: "absolute", left: 10, top: 10, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: "rgba(0,0,0,0.55)" }}>
          <Text variant="caption" maxFontSizeMultiplier={1.3} style={{ color: "#fff" }}>
            {t.upNext}
          </Text>
        </View>
        {started ? (
          <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 4, backgroundColor: "rgba(255,255,255,0.28)" }}>
            <View style={{ width: `${Math.round(Math.max(0.03, Math.min(1, progress)) * 100)}%`, height: "100%", backgroundColor: "#fff" }} />
          </View>
        ) : null}
      </ClipFrame>
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 gap-1">
          <Text numberOfLines={2} maxFontSizeMultiplier={1.3} style={titleStyle(24)}>
            {p.name}
          </Text>
          <Text variant="subheadline" nums numberOfLines={1} className="text-muted-foreground">
            {meta}
          </Text>
        </View>
        <View
          accessible={false}
          style={{ width: PLAY, height: PLAY, borderRadius: PLAY / 2, backgroundColor: colors.foreground, alignItems: "center", justifyContent: "center", paddingLeft: 3 }}
        >
          <Icon name="play" size={22} color={colors.background} />
        </View>
      </View>
    </Tappable>
  );
}
