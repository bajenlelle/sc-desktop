/**
 * My highlights: the pitch for the player's own highlight videos, which they
 * make in the free desktop app (apps/web .../my-highlights/page.tsx is the
 * web's version).
 *
 * It shows the outcome instead of the tool: a real highlight playing as a
 * muted 9:16 loop (ReelLoop; Pedro's, with his OK), then one line on what the
 * player gets. When the player can be found on their team's roster, a card
 * greets them as themselves with their plays in the club's games
 * (use-highlights-pitch.ts). The ask is the free download, the upsell happens
 * in the desktop app at its quota and watermark gates.
 *
 * App Store 3.1.1 / 3.1.3: this screen reads club and league data only (the
 * team the player picked, its roster, and play counts over the club's games
 * through `my_club_play_counts`), never plan tier or personal-space content,
 * and unlocks nothing. No outbound link either: a link to anywhere on
 * scoutable.se is two taps from the price list, and "no calls to action for
 * purchase outside of the app" is the condition the 3.1.3(f) exemption rests
 * on. The close is an instruction to act on later, from a computer; the loop
 * is a media file on scoutable.se, fetched, not linked. Don't turn the close
 * back into a button. (Build 3 was rejected for both: a list unlocked by a
 * web purchase and a CTA pointing at the marketing page.)
 */
import { useEffect, useRef } from "react";
import { useWindowDimensions, View } from "react-native";
import { Image } from "expo-image";
import { useIsFocused } from "expo-router";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { playCountLine } from "@scoutable/shared/lib/highlight-pitch";
import { MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { useThemeColors } from "@/lib/theme-context";
import { trackEvent } from "@/lib/analytics";
import { timing } from "@/lib/motion";
import { useHighlightsPitch, type HighlightsPitchPlayer } from "@/lib/use-highlights-pitch";
import { Avatar } from "@/components/Avatar";
import { Card } from "@/components/ui/Card";
import { ReelLoop } from "@/components/highlights/ReelLoop";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Screen } from "@/components/shell/Screen";
import { Text } from "@/components/ui/Text";

// Twelve seconds of a real highlight, 640×1136, no audio track (sc-landing public/videos), and its first frame.
const REEL_URL = "https://scoutable.se/videos/highlights-pedro.mp4";
const REEL_POSTER_URL = "https://scoutable.se/posters/highlights-pedro.jpg";

const ROWS: { icon: IconName; title: string; body: string }[] = [
  {
    icon: "wand",
    title: "Found for you",
    body: "Every basket, block and steal with your name, from every game you add.",
  },
  {
    icon: "phone",
    title: "Framed for your phone",
    body: "Each play is cropped around you, ready for Instagram and TikTok.",
  },
];

const cardIn = FadeIn.duration(timing.fadeIn * 2).reduceMotion(ReduceMotion.System);

export default function HighlightsScreen() {
  const colors = useThemeColors();
  const { width } = useWindowDimensions();
  const reelWidth = Math.min(260, Math.round(width * 0.58));
  const pitch = useHighlightsPitch();

  // Once per visit, when the lookup has settled, so `personalised` is known.
  const focused = useIsFocused();
  const sentRef = useRef(false);
  useEffect(() => {
    if (!focused) {
      sentRef.current = false;
      return;
    }
    if (!pitch.loaded || sentRef.current) return;
    sentRef.current = true;
    trackEvent("highlights_pitch_viewed", { personalised: !!pitch.player, plays: pitch.counts?.plays ?? null });
  }, [focused, pitch.loaded, pitch.player, pitch.counts]);

  return (
    <Screen title="My highlights" menu contentClassName="gap-6 pt-4 pb-6">
      <ReelLoop
        videoUrl={REEL_URL}
        posterUrl={REEL_POSTER_URL}
        width={reelWidth}
        accessibilityLabel="A player's highlight video: his baskets from one game, each framed around him in portrait"
      />

      <View className="gap-1.5 px-6">
        <Text variant="title2" accessibilityRole="header" className="text-center">
          Your best plays, ready for Reels
        </Text>
        <Text variant="subheadline" className="text-center text-muted-foreground">
          Every basket, block and steal of yours, framed around you in 9:16. Automatically.
        </Text>
      </View>

      {pitch.player ? (
        <Animated.View entering={cardIn}>
          <PlayerCard player={pitch.player} countLine={playCountLine(pitch.counts)} />
        </Animated.View>
      ) : null}

      <View>
        {ROWS.map((r) => (
          <View key={r.title} className="flex-row items-start gap-3 px-4 py-2.5">
            <View className="mt-0.5">
              <Icon name={r.icon} size={18} color={colors.mutedForeground} />
            </View>
            <View className="min-w-0 flex-1">
              <Text>{r.title}</Text>
              <Text variant="subheadline" className="text-muted-foreground">
                {r.body}
              </Text>
            </View>
          </View>
        ))}
      </View>

      <View className="items-center gap-1 px-6 pt-2">
        <View className="mb-1.5">
          <Icon name="computer" size={24} color={colors.mutedForeground} />
        </View>
        <Text variant="headline" className="text-center">
          Get it on your computer
        </Text>
        <Text variant="subheadline" className="max-w-[320px] text-center text-muted-foreground">
          Free for Mac and Windows. Download it at scoutable.se on your computer and sign in with this account.
        </Text>
      </View>
    </Screen>
  );
}

const PHOTO = 52;

/** The player as themselves: photo (or initials), number and name, team, and their plays in the club's games. */
function PlayerCard({ player, countLine }: { player: HighlightsPitchPlayer; countLine: string | null }) {
  const colors = useThemeColors();
  const photo = playerPhotoUrl(MEDIA_BASE, player.photoKey, "S1");
  const title = player.number ? `#${player.number} ${player.name}` : player.name;
  return (
    <Card>
      <View
        className="flex-row items-center gap-3 px-4 py-3"
        accessible
        accessibilityLabel={[player.number ? `Number ${player.number}` : null, player.name, player.teamName, countLine].filter(Boolean).join(", ")}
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
        <View className="min-w-0 flex-1">
          <Text variant="headline" numberOfLines={1}>
            {title}
          </Text>
          {player.teamName ? (
            <Text variant="subheadline" className="text-muted-foreground" numberOfLines={1}>
              {player.teamName}
            </Text>
          ) : null}
          {countLine ? (
            <Text variant="subheadline" className="mt-1">
              {countLine}
            </Text>
          ) : null}
        </View>
      </View>
    </Card>
  );
}
