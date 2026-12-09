import { useState } from "react";
import { View } from "react-native";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { deleteAccount } from "@/lib/account";
import { useCopy } from "@/lib/i18n";
import { SETTINGS_COPY } from "@/lib/i18n/messages/settings";
import { SheetBackButton } from "@/components/shell/GlassButton";
import { Screen } from "@/components/shell/Screen";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { titleStyle } from "@/lib/fonts";

/**
 * Account erasure, a page of the settings sheet with a typed confirmation: a
 * double alert is one reflexive tap away from irreversible; typing DELETE is
 * deliberate. The same confirm word as the web dialog in each language
 * (RADERA, DELETE); it is checked here only. Back
 * leaves without deleting.
 */
export default function DeleteAccountPage() {
  const { user } = useAuth();
  const t = useCopy(SETTINGS_COPY);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    const result = await deleteAccount();
    if (!result.ok) {
      setError(
        result.error === "unauthorized"
          ? t.deleteSession
          : result.error === "last_admin"
            ? t.deleteLastAdmin(result.orgName)
            : result.error === "network"
              ? t.deleteOffline
              : t.deleteFailed,
      );
      setDeleting(false);
      return;
    }
    // The server already revoked the user; signing out locally flips the
    // auth listener, which redirects to sign-in. No manual navigation.
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // The session is dead either way.
    }
  }

  return (
    <Screen title={t.deleteAccount} sheet leading={<SheetBackButton />} contentClassName="gap-4 px-4 pt-2">
      <View className="gap-1">
        <Text accessibilityRole="header" style={titleStyle(24)}>
          {t.deleteTitle}
        </Text>
        <Text className="mt-1.5 text-muted-foreground">
          {t.deleteBodyBefore}
          <Text className="font-semibold text-foreground">{user?.email ?? ""}</Text>
          {t.deleteBodyAfter}
        </Text>
      </View>
      <TextField
        label={t.typeToConfirm(t.confirmWord)}
        value={confirmText}
        onChangeText={setConfirmText}
        placeholder={t.confirmWord}
        autoCapitalize="characters"
        autoCorrect={false}
        error={error}
      />
      <Button variant="destructive" size="xl" loading={deleting} disabled={confirmText.trim() !== t.confirmWord} onPress={handleDelete}>
        {t.deleteAccount}
      </Button>
    </Screen>
  );
}
