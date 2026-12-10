/**
 * A club: its crest (organizations.logo_url) contained on white, else its
 * initials on a neutral fill. Square with rounded corners on purpose: teams
 * are round (TeamCrest), spaces never are.
 */
import { useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { initials } from "@/lib/format";
import { interStyle } from "@/lib/fonts";
import { Text } from "@/components/ui/Text";
import { useThemeColors } from "@/lib/theme-context";

export function ClubBadge({ name, logoUrl, size = 28 }: { name: string; logoUrl: string | null | undefined; size?: number }) {
  const colors = useThemeColors();
  const [broken, setBroken] = useState<string | null>(null);
  const show = !!logoUrl && broken !== logoUrl;
  const radius = Math.round(size * 0.24);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        borderCurve: "continuous",
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: show ? "#ffffff" : colors.fill2,
        borderWidth: 1,
        borderColor: colors.separator,
      }}
    >
      {show ? (
        <Image
          source={{ uri: logoUrl! }}
          style={{ width: size * 0.76, height: size * 0.76 }}
          contentFit="contain"
          transition={150}
          onError={() => setBroken(logoUrl!)}
        />
      ) : (
        <Text maxFontSizeMultiplier={1.2} style={[interStyle(600), { fontSize: Math.max(8, Math.round(size * 0.36)), color: colors.mutedForeground }]}>
          {initials(name)}
        </Text>
      )}
    </View>
  );
}
