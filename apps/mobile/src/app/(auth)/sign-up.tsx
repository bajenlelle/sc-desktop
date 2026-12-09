import { useEffect, useRef, useState } from "react";
import { BackHandler, View, type TextInput } from "react-native";
import { router } from "expo-router";
import { supabase } from "@/lib/supabase";
import { identifyUser, trackEvent } from "@/lib/analytics";
import { useCopy } from "@/lib/i18n";
import { AUTH_COPY } from "@/lib/i18n/messages/auth";
import { AuthError, AuthStatus, FieldGroup, FieldRow, GroupField, PasswordField } from "@/components/auth/AuthFrame";
import { ChoiceTiles, RolePicture } from "@/components/auth/ChoiceTiles";
import { FocusedStep, StepSwitch } from "@/components/auth/FocusedStep";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";

type DeclaredRole = "coach" | "player";

/** Back to the sign-in screen this was opened from, or to a fresh one. */
function backToSignIn() {
  if (router.canGoBack()) router.back();
  else router.replace("/sign-in");
}

/**
 * Creating an account in two focused steps: "Vem är du?" as two tiles with
 * a picture of what each gets, then the name, email and password under a
 * title that says what you get. The password has a show/hide toggle in
 * place of a second "confirm" field (the web's form). Then "Kolla din
 * inkorg", with the way back if the address was wrong.
 */
export default function SignUp() {
  const t = useCopy(AUTH_COPY);
  const [step, setStep] = useState<1 | 2>(1);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Mobile is the player app: the choice starts on "Jag spelar" (the web has no default).
  const [role, setRole] = useState<DeclaredRole>("player");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const lastRef = useRef<TextInput>(null);
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  // Android's back on the second step goes to the first, as Tillbaka does.
  useEffect(() => {
    if (step !== 2 || done) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setStep(1);
      return true;
    });
    return () => sub.remove();
  }, [step, done]);

  async function handleSignUp() {
    if (!firstName.trim() || !email.trim() || !password || submitting) return;
    setError(null);
    if (password.length < 6) {
      trackEvent("signup_failed", { reason: "password_short", surface: "mobile", declared_role: role });
      setError(t.passwordShort);
      return;
    }
    setSubmitting(true);
    try {
      const { data, error: err } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: `${firstName.trim()} ${lastName.trim()}`.trim(),
            declared_role: role,
          },
        },
      });
      if (err) {
        trackEvent("signup_failed", { reason: err.code ?? "unknown", surface: "mobile", declared_role: role });
        setError(err.message);
      } else {
        // An address that already has an account comes back with no identities
        // (Supabase keeps that private): the inbox screen shows, but no account was made.
        if (data.user && (data.user.identities?.length ?? 0) === 0) {
          trackEvent("signup_failed", { reason: "email_taken", surface: "mobile", declared_role: role });
        } else {
          // Tie this device to the new account now, so the signup joins up with the sign-in after the email.
          if (data.user) identifyUser(data.user.id, { email: email.trim(), declared_role: role });
          trackEvent("signed_up", { declared_role: role, surface: "mobile" });
        }
        setDone(true);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <FocusedStep
        wordmark
        action={
          <Button size="xl" onPress={backToSignIn}>
            {t.signIn}
          </Button>
        }
      >
        <AuthStatus title={t.inboxTitle}>
          {t.inboxBefore}
          <Text className="font-semibold text-foreground">{email.trim()}</Text>
          {t.inboxAfter}
        </AuthStatus>
        <StepSwitch
          question={t.wrongEmail}
          action={t.startOver}
          onPress={() => {
            setDone(false);
            setStep(2);
          }}
        />
      </FocusedStep>
    );
  }

  if (step === 1) {
    return (
      <FocusedStep
        key="role"
        step={1}
        steps={2}
        progressLabel={t.step(1, 2)}
        title={t.roleTitle}
        action={
          <Button size="xl" onPress={() => setStep(2)}>
            {t.continue}
          </Button>
        }
      >
        <ChoiceTiles<DeclaredRole>
          label={t.roleTitle}
          value={role}
          onChange={setRole}
          options={[
            {
              value: "player",
              title: t.rolePlayer,
              hint: t.rolePlayerHint,
              picture: <RolePicture role="player" pts={t.picturePts} clips={t.pictureClips} />,
            },
            {
              value: "coach",
              title: t.roleCoach,
              hint: t.roleCoachHint,
              picture: <RolePicture role="coach" pts={t.picturePts} clips={t.pictureClips} />,
            },
          ]}
        />
        <StepSwitch question={t.haveAccount} action={t.signIn} onPress={backToSignIn} />
      </FocusedStep>
    );
  }

  return (
    <FocusedStep
      key="details"
      step={2}
      steps={2}
      progressLabel={t.step(2, 2)}
      title={t.signupTitle[role]}
      onBack={() => setStep(1)}
      backLabel={t.back}
      action={
        <Button size="xl" onPress={handleSignUp} loading={submitting} disabled={!firstName.trim() || !email.trim() || !password}>
          {t.createAccount}
        </Button>
      }
    >
      <View className="gap-3">
        <FieldGroup>
          <FieldRow>
            <GroupField
              accessibilityLabel={t.firstName}
              placeholder={t.firstName}
              value={firstName}
              onChangeText={setFirstName}
              autoComplete="given-name"
              textContentType="givenName"
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => lastRef.current?.focus()}
            />
            <GroupField
              ref={lastRef}
              accessibilityLabel={t.lastName}
              placeholder={t.lastName}
              value={lastName}
              onChangeText={setLastName}
              autoComplete="family-name"
              textContentType="familyName"
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => emailRef.current?.focus()}
            />
          </FieldRow>
          <GroupField
            ref={emailRef}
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
            accessibilityLabel={t.passwordNew}
            placeholder={t.passwordNew}
            showLabel={t.showPassword}
            hideLabel={t.hidePassword}
            value={password}
            onChangeText={setPassword}
            autoComplete="new-password"
            textContentType="newPassword"
            returnKeyType="go"
            onSubmitEditing={handleSignUp}
          />
        </FieldGroup>
        <AuthError message={error} />
      </View>
    </FocusedStep>
  );
}
