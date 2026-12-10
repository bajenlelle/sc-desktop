import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, View, type TextInput } from "react-native";
import { router } from "expo-router";
import * as AppleAuthentication from "expo-apple-authentication";
import { isNewAccount } from "@scoutable/shared/lib/new-account";
import { supabase } from "@/lib/supabase";
import { trackEvent } from "@/lib/analytics";
import { isNativeAppleAvailable, signInWithAppleNative, signInWithProvider } from "@/lib/oauth";
import { useAppTheme, useThemeColors } from "@/lib/theme-context";
import { useCopy } from "@/lib/i18n";
import { AUTH_COPY } from "@/lib/i18n/messages/auth";
import { AppleLogo, AuthDivider, AuthError, FieldGroup, GoogleLogo, GroupField, PasswordField } from "@/components/auth/AuthFrame";
import { FocusedStep, StepLink, StepSwitch } from "@/components/auth/FocusedStep";
import { Button } from "@/components/ui/Button";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

/** Supabase's own messages, in the reader's language where we know them. */
function signInError(message: string, t: typeof AUTH_COPY.sv): string {
  if (/invalid login credentials/i.test(message)) return t.wrongPassword;
  if (/email not confirmed/i.test(message)) return t.notConfirmed;
  return message;
}

/**
 * Signing in, as a focused step: the wordmark, "Välkommen tillbaka." and one
 * line, the two fields, Apple and Google under them (Apple's outlined style
 * in light, so the ink button stays the one primary), and Logga in at the
 * foot, riding on the keyboard.
 */
export default function SignIn() {
  const t = useCopy(AUTH_COPY);
  const colors = useThemeColors();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<"google" | "apple" | null>(null);
  // Apple's own button on iOS (the HIG requires its styling); Android signs
  // in with Apple through the browser, behind an outlined button like the web's.
  const [nativeApple, setNativeApple] = useState(false);
  const { resolvedMode } = useAppTheme();
  const passwordRef = useRef<TextInput>(null);

  useEffect(() => {
    let active = true;
    void isNativeAppleAvailable().then((ok) => {
      if (active) setNativeApple(ok);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleSignIn() {
    if (!email.trim() || !password || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (err) setError(signInError(err.message, t));
      // Success: the auth listener flips state and (auth)/_layout redirects.
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOAuth(provider: "google" | "apple") {
    setError(null);
    setOauthLoading(provider);
    try {
      const signedIn =
        provider === "apple" && nativeApple ? await signInWithAppleNative() : await signInWithProvider(provider);
      // Apple and Google make the account on the first sign-in, with no signup form to fire `signed_up`.
      if (signedIn) {
        const { data } = await supabase.auth.getUser();
        if (isNewAccount(data.user?.created_at)) trackEvent("signed_up", { surface: "mobile", provider });
      }
      // Success: the auth listener flips state and (auth)/_layout redirects.
    } catch {
      // Provider errors ("invalid_client", "Unacceptable audience") tell the
      // player nothing they can act on: name the way back in instead.
      setError(t.providerFailed(provider === "apple" ? "Apple" : "Google"));
    } finally {
      setOauthLoading(null);
    }
  }

  const dark = resolvedMode === "dark";

  return (
    <FocusedStep
      wordmark
      title={t.loginTitle}
      subtitle={t.loginLead}
      action={
        <Button size="xl" onPress={handleSignIn} loading={submitting} disabled={!email.trim() || !password}>
          {t.signIn}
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
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => passwordRef.current?.focus()}
          />
          <PasswordField
            ref={passwordRef}
            accessibilityLabel={t.password}
            placeholder={t.password}
            showLabel={t.showPassword}
            hideLabel={t.hidePassword}
            value={password}
            onChangeText={setPassword}
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={handleSignIn}
          />
        </FieldGroup>
        <AuthError message={error} />
        <View className="self-start">
          <StepLink label={t.forgot} onPress={() => router.push("/forgot-password")} />
        </View>
      </View>

      <AuthDivider label={t.or} />

      <View className="gap-2">
        {nativeApple ? (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            // Apple's outlined style in light (allowed by its guidelines), its black one in dark: never ink-on-ink beside the primary.
            buttonStyle={
              dark ? AppleAuthentication.AppleAuthenticationButtonStyle.BLACK : AppleAuthentication.AppleAuthenticationButtonStyle.WHITE_OUTLINE
            }
            cornerRadius={12}
            style={{ height: 50 }}
            onPress={() => handleOAuth("apple")}
          />
        ) : (
          <Tappable
            accessibilityRole="button"
            onPress={() => handleOAuth("apple")}
            disabled={oauthLoading !== null}
            scaleTo={0.98}
            className={({ pressed }) => (pressed ? "h-[50px] flex-row items-center justify-center gap-2 rounded-[12px] border border-separator bg-fill-3" : "h-[50px] flex-row items-center justify-center gap-2 rounded-[12px] border border-separator bg-card")}
          >
            {oauthLoading === "apple" ? <ActivityIndicator color={colors.foreground} /> : <AppleLogo color={colors.foreground} />}
            <Text className="font-medium">{t.continueApple}</Text>
          </Tappable>
        )}
        <Button
          variant="outline"
          size="xl"
          onPress={() => handleOAuth("google")}
          loading={oauthLoading === "google"}
          icon={<GoogleLogo />}
        >
          {t.continueGoogle}
        </Button>
      </View>

      <StepSwitch question={t.newHere} action={t.createOne} onPress={() => router.push("/sign-up")} />
    </FocusedStep>
  );
}
