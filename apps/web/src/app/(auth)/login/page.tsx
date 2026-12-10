"use client";

export const dynamic = "force-dynamic";

import { useState, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthDivider, AuthError, AuthHeading, AuthSwitch, FieldGroup, GroupField, PasswordField } from "@/components/auth/auth-frame";
import { SocialSignIn } from "@/components/auth/social-sign-in";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { useCopy } from "@/lib/i18n";
import { AUTH_COPY } from "@/lib/i18n/messages/auth";
import { trackEvent } from "@/lib/analytics";
import { safeNext } from "@scoutable/shared/lib/safe-next";
import { DEFAULT_NEXT, withNext } from "@/lib/with-next";
import { pendingInvitePath } from "@/lib/pending-invite";

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextParam = safeNext(searchParams.get("next")) ?? DEFAULT_NEXT;
  const t = useCopy(AUTH_COPY);
  // What an auth redirect wants the person to know before they sign in.
  const notice = t.notices[searchParams.get("notice") ?? ""] ?? null;
  const urlError = searchParams.get("error") === "auth_callback_error" ? t.errors.callback : null;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const supabase = createClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    // An invite the account signed up for, confirmed in another browser.
    router.push(nextParam === DEFAULT_NEXT ? (pendingInvitePath(data.user) ?? nextParam) : nextParam);
  }

  async function signInWithProvider(provider: "google" | "apple") {
    trackEvent("login_provider_clicked", { provider });
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextParam)}&via=${provider}`,
      },
    });
    if (error) throw new Error(error.message);
  }

  return (
    <>
      <AuthHeading title={t.loginTitle} description={notice ?? t.loginLead} />
      <form onSubmit={handleSubmit} className="grid gap-3">
        <FieldGroup>
          <GroupField
            id="email"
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
            id="password"
            aria-label={t.password}
            placeholder={t.password}
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            showLabel={t.showPassword}
            hideLabel={t.hidePassword}
          />
        </FieldGroup>
        <AuthError message={error ?? urlError} />
        <Button type="submit" size="xl" disabled={loading}>
          {loading && <Loader2 className="animate-spin" />}
          {t.signIn}
        </Button>
        <Link
          href={withNext("/reset-password", nextParam)}
          className="justify-self-center py-2 text-callout font-medium text-muted-foreground hover:text-foreground"
        >
          {t.forgot}
        </Link>
      </form>
      <AuthDivider label={t.or} />
      <SocialSignIn onProvider={signInWithProvider} />
      <AuthSwitch question={t.newHere} href={withNext("/signup", nextParam)} action={t.createOne} />
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  );
}
