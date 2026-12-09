/**
 * The face in a play (the web's PlayFace): the league portrait, a cut-out on
 * white, cropped to the head; initials on a neutral fill when there is no
 * photo. A ring in the player's team colour marks a play that is theirs.
 */
import { useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { initials } from "@/lib/format";
import { interStyle } from "@/lib/fonts";
import { Text } from "@/components/ui/Text";
import { useThemeColors } from "@/lib/theme-context";

export function PlayFace({
  name,
  photoUrl,
  size = 40,
  ring,
}: {
  name: string;
  photoUrl: string | null | undefined;
  size?: number;
  /** The ring's colour when the play is the signed-in player's. */
  ring?: string | null;
}) {
  const colors = useThemeColors();
  const [broken, setBroken] = useState(false);
  const show = !!photoUrl && !broken;
  const face = (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: show ? "#ffffff" : colors.fill2,
        borderWidth: ring ? 0 : 1,
        borderColor: colors.separator,
      }}
    >
      {show ? (
        <Image source={{ uri: photoUrl! }} style={{ width: size, height: size }} contentFit="cover" contentPosition="top" onError={() => setBroken(true)} />
      ) : (
        <Text maxFontSizeMultiplier={1.2} style={[interStyle(600), { fontSize: Math.round(size * 0.36), color: colors.mutedForeground }]}>
          {initials(name)}
        </Text>
      )}
    </View>
  );
  if (!ring) return face;
  // Ring outside a gap in the page colour, as the web's double box-shadow.
  return (
    <View style={{ padding: 2, borderRadius: size / 2 + 4, borderWidth: 2, borderColor: ring }}>
      {face}
    </View>
  );
}
