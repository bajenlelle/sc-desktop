import { useRef } from "react";
import { Keyboard, View } from "react-native";
import { router } from "expo-router";
import { Avatar } from "@/components/Avatar";
import { Tappable } from "@/components/ui/Tappable";
import { useAuth } from "@/lib/auth-context";
import { useCopy } from "@/lib/i18n";
import { NAV_COPY } from "@/lib/i18n/messages/nav";
import { pressScale } from "@/lib/motion";
import { useMyPhotoUrl } from "@/lib/use-my-player";
import { useThemeColors } from "@/lib/theme-context";

/**
 * The root screens' leading button: your face (the league portrait once the
 * app knows which player you are, else your photo or initials), opening
 * Settings as a sheet, as Linear's and Strava's apps do. Replaced the sidebar's
 * account row and menu button.
 */
export function AccountButton() {
  const colors = useThemeColors();
  const t = useCopy(NAV_COPY);
  const { profile } = useAuth();
  const photo = useMyPhotoUrl();
  // A second tap while the sheet rises would stack another one.
  const openedAt = useRef(0);
  const name = profile?.fullName ?? profile?.email ?? t.account;
  return (
    <Tappable
      scaleTo={pressScale.control}
      accessibilityRole="button"
      accessibilityLabel={t.settings(name)}
      hitSlop={6}
      onPress={() => {
        const now = Date.now();
        if (now - openedAt.current < 1000) return;
        openedAt.current = now;
        Keyboard.dismiss();
        router.push("/profile");
      }}
    >
      <View style={{ width: 40, height: 40, borderRadius: 20, padding: 2, backgroundColor: colors.fill2 }}>
        <Avatar name={name} url={photo ?? profile?.avatarUrl} size={36} />
      </View>
    </Tappable>
  );
}
