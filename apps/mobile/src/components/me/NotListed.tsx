/**
 * Me for a player who skipped "Who are you?" (not in the league's list: another
 * league, a new signing), the web's NotListed on the phone. One hero line, the
 * three things they will do in the desktop app, each with a still from it, how
 * to get it, and the list again under their team's crest.
 *
 * App Store 3.1.3: no button and no link to the desktop app or scoutable.se,
 * and no plan or price ("two games free" stays on the web). The "how" line is
 * an instruction for later, from a computer (see the Me tab's header comment).
 */
import { View } from "react-native";
import { Image } from "expo-image";
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated";
import type { PlayerCopy } from "@scoutable/shared/lib/player-copy";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";
import { cn } from "@/lib/cn";
import { displayStyle } from "@/lib/fonts";
import { springs } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme-context";
import { TeamCrest } from "@/components/TeamCrest";
import { Icon } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

const STILLS = {
  import: require("../../../assets/get-started/import.jpg"),
  playlist: require("../../../assets/get-started/playlist.jpg"),
  export: require("../../../assets/get-started/export.jpg"),
} as const;

const heroIn = FadeInDown.springify()
  .damping(springs.gentle.damping ?? 41)
  .stiffness(springs.gentle.stiffness ?? 421)
  .reduceMotion(ReduceMotion.System);

export function NotListed({ t, how, team, onLookAgain }: { t: PlayerCopy; how: string; team: LeagueTeam | null; onLookAgain: () => void }) {
  const colors = useThemeColors();
  return (
    <View style={{ gap: 28 }}>
      {/* The one entrance on the screen: the hero line rises into place. */}
      <Animated.View entering={heroIn} style={{ paddingHorizontal: 16, paddingTop: 8 }}>
        <Text variant="subheadline" className="font-semibold text-muted-foreground">
          {t.notFoundHeader}
        </Text>
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={1.2}
          style={[displayStyle(800), { fontSize: 52, lineHeight: 50, paddingTop: 10, textTransform: "uppercase", color: colors.foreground }]}
        >
          {t.notListedHero}
        </Text>
        <Text className="mt-3 text-muted-foreground">{t.notListedLine}</Text>
      </Animated.View>

      <View className="border-y border-separator">
        {t.notListedSteps.map((step, i) => (
          <View key={step.image} className={i > 0 ? "flex-row items-center gap-3 border-t border-separator px-4 py-3" : "flex-row items-center gap-3 px-4 py-3"}>
            <Image
              source={STILLS[step.image]}
              accessible={false}
              contentFit="cover"
              style={{ width: 88, aspectRatio: 4 / 3, borderRadius: 12, backgroundColor: colors.fill2, borderWidth: 0.5, borderColor: colors.separator }}
            />
            <View className="min-w-0 flex-1">
              <Text className="font-semibold" numberOfLines={1}>
                {step.title}
              </Text>
              <Text variant="subheadline" className="text-muted-foreground" numberOfLines={2}>
                {step.body}
              </Text>
            </View>
          </View>
        ))}
      </View>

      <Text variant="subheadline" className="px-4 text-muted-foreground">
        {how}
      </Text>

      <Tappable
        accessibilityRole="button"
        accessibilityLabel={t.claimAgain}
        onPress={onLookAgain}
        scaleTo={1}
        className={({ pressed }) => cn("min-h-[60px] flex-row items-center gap-3 border-y border-separator px-4 py-2.5", pressed && "bg-fill-1")}
      >
        {team ? (
          <TeamCrest team={team} size={40} />
        ) : (
          <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.fill1 }}>
            <Icon name="search" size={18} color={colors.mutedForeground} />
          </View>
        )}
        <View className="min-w-0 flex-1">
          <Text className="font-semibold" numberOfLines={1}>
            {t.claimAgain}
          </Text>
          <Text variant="subheadline" className="text-muted-foreground" numberOfLines={1}>
            {t.claimAgainMeta}
          </Text>
        </View>
        <Icon name="chevronRight" size={16} color={colors.mutedForeground} />
      </Tappable>
    </View>
  );
}
