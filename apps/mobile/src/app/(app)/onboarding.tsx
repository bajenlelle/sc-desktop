import { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { joinByCode } from "@scoutable/shared/lib/profile-db";
import { supabase } from "@/lib/supabase";
import { trackEvent } from "@/lib/analytics";
import { signOutAndCleanup } from "@/lib/notifications";
import { useAuth } from "@/lib/auth-context";
import { successHaptic } from "@/lib/haptics";
import { useCopy } from "@/lib/i18n";
import { JOIN_COPY } from "@/lib/i18n/messages/join";
import { AuthError, FieldGroup, GroupField } from "@/components/auth/AuthFrame";
import { FocusedStep, StepTextAction } from "@/components/auth/FocusedStep";
import { Button } from "@/components/ui/Button";

/** Accepts a raw code or a pasted /join/<code> URL (same regex as web). */
function extractCode(input: string): string {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/\/join\/([A-Za-z0-9]{4,10})(?:\?|#|\/|$)/);
  return (urlMatch ? urlMatch[1] : trimmed).toUpperCase();
}

/**
 * Joining a club by its code, as a focused step: the code or the pasted
 * link, and Gå med at the foot. Opened from the no-club screen (Tillbaka
 * returns there); reached any other way, Logga ut is the way out.
 */
export default function Onboarding() {
  const t = useCopy(JOIN_COPY);
  const [canGoBack] = useState(() => router.canGoBack());
  const { setActiveOrg, reloadProfile } = useAuth();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleJoin() {
    if (!input.trim() || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const code = extractCode(input);
      const result = await joinByCode(supabase, code);
      trackEvent("org_joined", { org_id: result.orgId });
      successHaptic();
      // Order matters: persist the org choice before the reload resolves it.
      setActiveOrg(result.orgId);
      await reloadProfile();
      router.replace("/playlists");
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t.failedBody);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FocusedStep
      title={t.codeTitle}
      subtitle={t.codeSubtitle}
      onBack={canGoBack ? () => router.back() : undefined}
      backLabel={t.back}
      action={
        <Button size="xl" onPress={handleJoin} loading={submitting} disabled={!input.trim()}>
          {t.join}
        </Button>
      }
      secondary={canGoBack ? undefined : <StepTextAction label={t.signOut} onPress={() => void signOutAndCleanup()} />}
    >
      <View className="gap-3">
        <FieldGroup>
          <GroupField
            accessibilityLabel={t.codeLabel}
            placeholder={t.codePlaceholder}
            value={input}
            onChangeText={setInput}
            autoCapitalize="characters"
            autoCorrect={false}
            autoFocus
            returnKeyType="join"
            onSubmitEditing={handleJoin}
          />
        </FieldGroup>
        <AuthError message={error} />
      </View>
    </FocusedStep>
  );
}
