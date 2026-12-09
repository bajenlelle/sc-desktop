import { StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { signOutAndCleanup } from "@/lib/notifications";
import { useCopy } from "@/lib/i18n";
import { ONBOARDING_COPY } from "@/lib/i18n/messages/onboarding";
import { useThemeColors } from "@/lib/theme-context";
import { ClipRowsPicture } from "@/components/auth/ChoiceTiles";
import { FocusedStep, StepTextAction } from "@/components/auth/FocusedStep";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";

/**
 * Where every account without a club lands. Every account has a personal
 * space, so a no-club user always reaches this screen, never /onboarding.
 *
 * This is the proof App Review asked for on the 2026-09-29 call: the app is
 * for club members, and an individual account (free, Rookie or Pro) must see a
 * screen that clearly says its Scoutable lives in the desktop app. It stays
 * the same for all of them. Branching on plan tier would unlock a screen on
 * the strength of a web purchase (3.1.1). No plan names, prices or links
 * either: anywhere on scoutable.se is two taps from the price list. The
 * English is exactly what App Review saw, and the Swedish says the same;
 * restyle it, don't reword it. The picture is what a club member gets: the
 * clips their coach shares, drawn with the app's own rows.
 */
export default function NoOrg() {
  const t = useCopy(ONBOARDING_COPY);
  const colors = useThemeColors();
  return (
    <FocusedStep
      wordmark
      title={t.noOrgTitle}
      action={
        <Button size="xl" onPress={() => router.push("/onboarding")}>
          {t.haveCode}
        </Button>
      }
      secondary={<StepTextAction label={t.signOut} onPress={() => void signOutAndCleanup()} />}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="mb-6 gap-3 rounded-[14px] bg-card p-3.5"
        style={{ borderWidth: StyleSheet.hairlineWidth, borderColor: colors.separator }}
      >
        <Text variant="footnote" className="font-semibold text-muted-foreground">
          {t.pictureShared}
        </Text>
        <ClipRowsPicture clips={t.pictureClips} />
      </View>
      <View className="gap-3">
        <Text className="text-muted-foreground">{t.noOrgShows}</Text>
        <Text className="text-muted-foreground">{t.noOrgOwn}</Text>
        <Text className="text-muted-foreground">{t.noOrgJoin}</Text>
      </View>
    </FocusedStep>
  );
}
