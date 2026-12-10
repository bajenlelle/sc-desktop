"use client";

export const dynamic = "force-dynamic";

import { RolePicture } from "@/components/onboarding/role-picture";
import { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  AuthDivider,
  AuthError,
  AuthHeading,
  AuthSwitch,
  ChoiceTiles,
  FieldGroup,
  GroupField,
  PasswordField,
} from "@/components/auth/auth-frame";
import { SocialSignIn } from "@/components/auth/social-sign-in";
import { Button } from "@/components/ui/button";
import { useCopy, useLang } from "@/lib/i18n";
import { AUTH_COPY } from "@/lib/i18n/messages/auth";
import { createClient } from "@/lib/supabase/client";
import { aliasUser, getStashedAttribution, identifyUser, trackEvent } from "@/lib/analytics";
import { safeNext } from "@scoutable/shared/lib/safe-next";
import { DEFAULT_NEXT, withNext } from "@/lib/with-next";
import { INVITE_CODE } from "@/lib/pending-invite";
import { SIGNUP_LANG_COOKIE, parseSignupLang } from "@/lib/signup-lang";

/**
 * Self-declared role: a copy and analytics signal only, never a permission
 * (membership roles govern access). Required so every email signup carries
 * it; OAuth signups are asked on their first run instead.
 */
type DeclaredRole = "coach" | "player";

function SignupContent() {
  const searchParams = useSearchParams();
  const t = useCopy(AUTH_COPY);
  const { setLang } = useLang();
  const next = safeNext(searchParams.get("next")) ?? DEFAULT_NEXT;
  // An invite travels on the account too, so it survives confirming the
  // email in another browser (lib/pending-invite.ts).
  const inviteCode = next.match(/^\/join\/([^/]+)$/)?.[1] ?? "";
  const pendingInvite = INVITE_CODE.test(inviteCode) ? inviteCode.toUpperCase() : null;
  // The landing page links here with `role` and `lang`; both optional.
  const roleParam = searchParams.get("role");
  const rolePrefilled = roleParam === "coach" || roleParam === "player";
  const lang = parseSignupLang(searchParams.get("lang"));
  const [declaredRole, setDeclaredRole] = useState<DeclaredRole | null>(rolePrefilled ? roleParam : null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Shown under the role tiles, not with the form's other errors, and gone once a role is picked.
  const [roleMissing, setRoleMissing] = useState(false);
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  // Arriving from the landing page in a language: the app speaks it from here on.
  useEffect(() => {
    if (lang) setLang(lang);
  }, [lang, setLang]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!declaredRole) {
      trackEvent("signup_failed", { reason: "missing_role", surface: "web" });
      setRoleMissing(true);
      document.getElementById("signup-role")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    if (!firstName.trim() || !lastName.trim()) {
      trackEvent("signup_failed", { reason: "missing_name", surface: "web", declared_role: declaredRole });
      setError(t.errors.name);
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: `${firstName.trim()} ${lastName.trim()}`,
          declared_role: declaredRole,
          ...(lang ? { lang } : {}),
          ...(pendingInvite ? { pending_invite: pendingInvite } : {}),
        },
        // `flow=signup` lets the callback tell a confirmed email from a
        // failed sign-in when the link opens in another browser.
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}&flow=signup`,
      },
    });

    if (error) {
      trackEvent("signup_failed", { reason: error.code ?? "unknown", surface: "web", declared_role: declaredRole });
      setError(error.message);
      setLoading(false);
      return;
    }

    const attribution = getStashedAttribution();
    // An address that already has an account comes back as a user with no
    // identities (Supabase doesn't say so, to keep addresses private): the
    // inbox screen still shows, but it made no account.
    if (data.user && (data.user.identities?.length ?? 0) === 0) {
      trackEvent("signup_failed", { reason: "email_taken", surface: "web", declared_role: declaredRole });
      setSuccess(true);
      setLoading(false);
      return;
    }
    // The account exists now: tie this visit (and the landing page's) to it.
    // The email link opens in a new tab with a fresh anonymous visitor, so
    // without this the signup never joins up with what the person does next.
    if (data.user) {
      identifyUser(data.user.id, { email, declared_role: declaredRole });
      if (attribution.ph_did) aliasUser(attribution.ph_did);
    }
    trackEvent("signed_up", {
      declared_role: declaredRole,
      surface: "web",
      lang: lang ?? "none",
      role_prefilled: rolePrefilled,
      ...attribution,
    });
    setSuccess(true);
    setLoading(false);
  }

  async function signInWithProvider(provider: "google" | "apple") {
    trackEvent("signup_provider_clicked", { provider });
    // The callback copies this onto the account (it can't see the query).
    if (lang) {
      document.cookie = `${SIGNUP_LANG_COOKIE}=${lang}; path=/; max-age=3600; samesite=lax; secure`;
    }
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}&via=${provider}`,
      },
    });
    if (error) throw new Error(error.message);
  }

  if (success) {
    return (
      <div>
        <AuthHeading title={t.inboxTitle} description={t.inboxBody(email)} />
        <p className="text-body text-muted-foreground">
          {pendingInvite ? t.inboxNext.invite : declaredRole === "player" ? t.inboxNext.player : t.inboxNext.coach}
        </p>
        <div className="mt-8 flex flex-col items-start gap-1">
          <Button asChild size="xl">
            <Link href={withNext("/login", next)}>{t.alreadyConfirmed} {t.signIn}</Link>
          </Button>
          <button
            type="button"
            onClick={() => setSuccess(false)}
            className="mt-2 h-11 self-center rounded-full px-4 text-[15px] font-medium text-muted-foreground hover:text-foreground"
          >
            {t.wrongEmail} {t.startOver}
          </button>
        </div>
      </div>
    );
  }

  const roleKey = declaredRole ?? "none";
  return (
    <>
      <AuthHeading title={t.signupTitle[roleKey]} description={t.signupLead[roleKey]} />
      <form onSubmit={handleSubmit} className="grid gap-3">
        <ChoiceTiles
          id="signup-role"
          label={t.roleLabel}
          value={declaredRole}
          invalid={roleMissing}
          onChange={(role) => {
            setDeclaredRole(role);
            setRoleMissing(false);
          }}
          options={[
            { value: "player", title: t.rolePlayer, hint: t.rolePlayerHint, picture: <RolePicture role="player" /> },
            { value: "coach", title: t.roleCoach, hint: t.roleCoachHint, picture: <RolePicture role="coach" /> },
          ]}
        />
        {roleMissing && <AuthError message={t.errors.role} />}
        <FieldGroup className="mt-2">
          <div className="flex divide-x divide-separator">
            <GroupField
              aria-label={t.firstName}
              placeholder={t.firstName}
              autoComplete="given-name"
              required
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
            />
            <GroupField
              aria-label={t.lastName}
              placeholder={t.lastName}
              autoComplete="family-name"
              required
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
            />
          </div>
          <GroupField
            type="email"
            aria-label={t.email}
            placeholder={t.email}
            autoComplete="email"
            inputMode="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <PasswordField
            aria-label={t.password}
            placeholder={t.passwordNew}
            autoComplete="new-password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            showLabel={t.showPassword}
            hideLabel={t.hidePassword}
          />
        </FieldGroup>
        <AuthError message={error} />
        <Button type="submit" size="xl" disabled={loading}>
          {loading && <Loader2 className="animate-spin" />}
          {t.createAccount}
        </Button>
      </form>
      <AuthDivider label={t.or} />
      <SocialSignIn onProvider={signInWithProvider} />
      <AuthSwitch question={t.haveAccount} href={withNext("/login", next)} action={t.signIn} />
    </>
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupContent />
    </Suspense>
  );
}
