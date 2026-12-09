import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useAuth } from "@/lib/auth-context";
import { useMyPhotoUrl } from "@/lib/use-my-player";
import { useThemeColors } from "@/lib/theme-context";
import { Avatar } from "@/components/Avatar";

/**
 * The account's face (the web's ProfileIdentity): the league's portrait of
 * the player when the app knows which player they are, on white since the
 * portraits are cut-outs; else the account's own photo, or its initials.
 */
export function AccountPicture({ size }: { size: number }) {
  const { profile } = useAuth();
  const colors = useThemeColors();
  const leaguePhoto = useMyPhotoUrl();
  if (leaguePhoto) {
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: "hidden",
          backgroundColor: "#ffffff",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.separator,
        }}
      >
        <Image source={{ uri: leaguePhoto }} style={{ width: size, height: size }} contentFit="cover" contentPosition="top" />
      </View>
    );
  }
  return <Avatar name={profile?.fullName} url={profile?.avatarUrl} size={size} />;
}
