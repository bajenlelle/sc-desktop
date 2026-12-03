/**
 * My highlights: the pitch for the player's own highlight videos, which they
 * make in the free desktop app (apps/web .../my-highlights/page.tsx is the
 * web's version).
 *
 * It shows the outcome instead of the tool: a real highlight playing as a
 * muted 9:16 loop (ReelLoop; Pedro's, with his OK) on the player's team
 * colour, then one line on what the player gets, in the watch screen's
 * condensed type. When the player can be found on their team's roster, a
 * trading card greets them as themselves (photo, number, name) with their
 * league season as a box-score strip (use-highlights-pitch.ts). The ask is the free download, the upsell happens
 * in the desktop app at its quota and watermark gates.
 *
 * App Store 3.1.1 / 3.1.3: this screen reads club and league data only (the
 * team the player picked, its roster, and the player's season from the
 * league's public statistics), never plan tier or personal-space content,
 * and unlocks nothing. No outbound link either: a link to anywhere on
 * scoutable.se is two taps from the price list, and "no calls to action for
 * purchase outside of the app" is the condition the 3.1.3(f) exemption rests
 * on. The close is an instruction to act on later, from a computer; the loop
 * is a media file on scoutable.se, fetched, not linked. Don't turn the close
 * back into a button. (Build 3 was rejected for both: a list unlocked by a
 * web purchase and a CTA pointing at the marketing page.)
 */
import { useEffect, useRef } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { Image } from "expo-image";
import { useIsFocused } from "expo-router";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { rgba } from "@scoutable/shared/lib/theme-derived";
import { MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { useAppTheme, useThemeColors } from "@/lib/theme-context";
import { displayStyle } from "@/lib/fonts";
import { trackEvent } from "@/lib/analytics";
import { timing } from "@/lib/motion";
import { useHighlightsPitch, type HighlightsPitchPlayer, type SeasonStrip } from "@/lib/use-highlights-pitch";
import { highlightsOpened } from "@scoutable/shared/lib/highlight-nudge";
import { updateNudgeMemory, useNudgeMemory } from "@/lib/highlight-nudge-store";
import { Avatar } from "@/components/Avatar";
import { StatTiles } from "@/components/report/ReportSectionView";
import { PlayTile } from "@/components/WatchClipRow";
import { washAlpha } from "@/components/watch/WatchHeader";
import { ReelLoop } from "@/components/highlights/ReelLoop";
import { Icon } from "@/components/ui/Icon";
import { Screen } from "@/components/shell/Screen";
import { Text } from "@/components/ui/Text";

// Twelve seconds of a real highlight, 640×1136, no audio track (sc-landing public/videos), and its first frame.
const REEL_URL = "https://scoutable.se/videos/highlights-pedro.mp4";
const REEL_POSTER_URL = "https://scoutable.se/posters/highlights-pedro.jpg";

// Each row leads with a play tile, as the watch list's rows do: a made basket's code, and the format.
const ROWS: { code: string; made: boolean; title: string; body: string }[] = [
  {
    code: "2PT",
    made: true,
    title: "Found for you",
    body: "Every basket, block and steal with your name, from every game you add.",
  },
  {
    code: "9:16",
    made: false,
    title: "Framed for your phone",
    body: "Each play is cropped around you, ready for Instagram and TikTok.",
  },
];

// Room above the caps for Swedish accents (Ö, Å), which a tight condensed line clips.
const display = (size: number) => [displayStyle(800), { fontSize: size, lineHeight: size * 1.02, paddingTop: size * 0.1, textTransform: "uppercase" as const }];

const cardIn = FadeIn.duration(timing.fadeIn * 2).reduceMotion(ReduceMotion.System);

export default function HighlightsScreen() {
  const colors = useThemeColors();
  const { width } = useWindowDimensions();
  const reelWidth = Math.min(260, Math.round(width * 0.58));
  const pitch = useHighlightsPitch();

  const focused = useIsFocused();
  // Each visit counts (it clears the sidebar's "New" and, after two, retires the nudge card).
  const nudge = useNudgeMemory();
  const visitRef = useRef(false);
  useEffect(() => {
    if (!focused) {
      visitRef.current = false;
      return;
    }
    if (!nudge.loaded || visitRef.current) return;
    visitRef.current = true;
    updateNudgeMemory(highlightsOpened);
  }, [focused, nudge.loaded]);

  // Once per visit, when the lookup has settled, so `personalised` is known.
  const sentRef = useRef(false);
  useEffect(() => {
    if (!focused) {
      sentRef.current = false;
      return;
    }
    if (!pitch.loaded || sentRef.current) return;
    sentRef.current = true;
    trackEvent("highlights_pitch_viewed", { personalised: !!pitch.player });
  }, [focused, pitch.loaded, pitch.player]);

  return (
    <Screen title="My highlights" menu contentClassName="gap-6 pb-6">
      {/* The player's team colour washing down behind the reel, as a playlist's header does. */}
      <View className="pt-4">
        <TeamWash color={pitch.tint} />
        <ReelLoop
          videoUrl={REEL_URL}
          posterUrl={REEL_POSTER_URL}
          width={reelWidth}
          accessibilityLabel="A player's highlight video: his baskets from one game, each framed around him in portrait"
        />
      </View>

      <View className="gap-2 px-6">
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.3} className="text-center text-foreground" style={display(34)}>
          Your best plays, ready for Reels
        </Text>
        <Text variant="subheadline" className="text-center text-muted-foreground">
          Every basket, block and steal of yours, framed around you in 9:16. Automatically.
        </Text>
      </View>

      {pitch.player ? (
        <Animated.View entering={cardIn}>
          <PlayerCard player={pitch.player} tint={pitch.tint} season={pitch.season} />
        </Animated.View>
      ) : null}

      <View>
        {ROWS.map((r) => (
          <View key={r.title} className="flex-row items-center gap-3.5 px-4 py-2">
            <PlayTile code={r.code} color={r.made ? colors.eventDot.make : null} playing={false} />
            <View className="min-w-0 flex-1">
              <Text className="font-medium">{r.title}</Text>
              <Text variant="subheadline" className="text-muted-foreground">
                {r.body}
              </Text>
            </View>
          </View>
        ))}
      </View>

      <View className="items-center gap-1.5 px-6 pt-2">
        <View className="mb-1">
          <Icon name="computer" size={24} color={colors.mutedForeground} />
        </View>
        <Text maxFontSizeMultiplier={1.3} className="text-center text-foreground" style={display(22)}>
          Get it on your computer
        </Text>
        <Text variant="subheadline" className="max-w-[320px] text-center text-muted-foreground">
          Free for Mac and Windows. Download it at scoutable.se on your computer and sign in with this account.
        </Text>
      </View>
    </Screen>
  );
}

/** The team colour fading out downwards, behind the top of the screen (WatchHeader's wash). */
function TeamWash({ color }: { color: string }) {
  const { resolvedMode } = useAppTheme();
  return (
    // Starts under the translucent title bar, so the colour runs up behind it with no edge.
    <Svg style={[StyleSheet.absoluteFill, { top: -160, bottom: "-30%" }]} preserveAspectRatio="none" viewBox="0 0 10 10" pointerEvents="none">
      <Defs>
        <LinearGradient id="hlwash" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={washAlpha(resolvedMode)} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Rect width="10" height="10" fill="url(#hlwash)" />
    </Svg>
  );
}

const PHOTO = 64;

/**
 * The player as themselves, the way a scouting report heads a player: the
 * photo ringed in the team's colour with the number on a disc, the name in
 * the condensed type, the team; then their league season as the report's
 * box-score strip (StatTiles), "Season averages · … · 12 games" under it.
 */
function PlayerCard({ player, tint, season }: { player: HighlightsPitchPlayer; tint: string; season: SeasonStrip | null }) {
  const colors = useThemeColors();
  const photo = playerPhotoUrl(MEDIA_BASE, player.photoKey, "S1");
  return (
    <View className="mx-4 gap-3 rounded-[16px] bg-card p-3.5" style={{ backgroundColor: rgba(tint, 0.14) }}>
      <View
        className="flex-row items-center gap-4"
        accessible
        accessibilityLabel={[player.number ? `Number ${player.number}` : null, player.name, player.teamName].filter(Boolean).join(", ")}
      >
        <View>
          <View
            style={{
              width: PHOTO + 6,
              height: PHOTO + 6,
              borderRadius: (PHOTO + 6) / 2,
              borderWidth: 2,
              borderColor: rgba(tint, 0.7),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {photo ? (
              <Image
                source={{ uri: photo }}
                style={{ width: PHOTO, height: PHOTO, borderRadius: PHOTO / 2, backgroundColor: colors.fill2 }}
                contentFit="cover"
                transition={150}
                accessibilityIgnoresInvertColors
              />
            ) : (
              <Avatar name={player.name} size={PHOTO} />
            )}
          </View>
          {player.number ? (
            <View
              style={{
                position: "absolute",
                right: -6,
                bottom: -4,
                minWidth: 28,
                height: 28,
                paddingHorizontal: 5,
                borderRadius: 14,
                backgroundColor: tint,
                borderWidth: 2.5,
                borderColor: colors.background,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text maxFontSizeMultiplier={1.2} style={[displayStyle(800), { fontSize: 16, lineHeight: 18, color: "#fff" }]}>
                {player.number}
              </Text>
            </View>
          ) : null}
        </View>
        <View className="min-w-0 flex-1">
          <Text numberOfLines={2} maxFontSizeMultiplier={1.3} className="text-foreground" style={display(26)}>
            {player.name}
          </Text>
          {player.teamName ? (
            <Text variant="footnote" numberOfLines={1} className="text-muted-foreground">
              {player.teamName}
            </Text>
          ) : null}
        </View>
      </View>
      {season && season.cells.length > 0 ? (
        <Animated.View entering={cardIn}>
          <StatTiles stats={{ cells: season.cells, context: season.context, asOf: "" }} />
        </Animated.View>
      ) : null}
    </View>
  );
}
