import { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { supabase } from "@/lib/supabase";
import { useCopy } from "@/lib/i18n";
import { AUTH_COPY } from "@/lib/i18n/messages/auth";
import { AuthError, AuthStatus, FieldGroup, GroupField } from "@/components/auth/AuthFrame";
import { FocusedStep } from "@/components/auth/FocusedStep";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";

function backToSignIn() {
  if (router.canGoBack()) router.back();
  else router.replace("/sign-in");
}

/** A new password, as a focused step: the email, and Skicka länk at the foot beside Tillbaka. */
export default function ForgotPassword() {
  const t = useCopy(AUTH_COPY);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleReset() {
    if (!email.trim() || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      // The reset link completes on the web app, as before.
      const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim());
      if (err) setError(err.message);
      else setSent(true);
    } finally {
      setSubmitting(false);
    }
  }

  if (sent) {
    return (
      <FocusedStep
        wordmark
        action={
          <Button size="xl" onPress={backToSignIn}>
            {t.backToSignIn}
          </Button>
        }
      >
        <AuthStatus title={t.inboxTitle}>
          {t.resetBefore}
          <Text className="font-semibold text-foreground">{email.trim()}</Text>
          {t.resetAfter}
        </AuthStatus>
      </FocusedStep>
    );
  }

  return (
    <FocusedStep
      wordmark
      title={t.resetTitle}
      subtitle={t.resetLead}
      onBack={backToSignIn}
      backLabel={t.back}
      action={
        <Button size="xl" onPress={handleReset} loading={submitting} disabled={!email.trim()}>
          {t.sendLink}
        </Button>
      }
    >
      <View className="gap-3">
        <FieldGroup>
          <GroupField
            accessibilityLabel={t.email}
            placeholder={t.email}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            returnKeyType="send"
            onSubmitEditing={handleReset}
          />
        </FieldGroup>
        <AuthError message={error} />
      </View>
    </FocusedStep>
  );
}
