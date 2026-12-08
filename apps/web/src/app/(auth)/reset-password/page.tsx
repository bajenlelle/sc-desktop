"use client";

export const dynamic = "force-dynamic";

import { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthError, AuthHeading, AuthSwitch, FieldGroup, GroupField, PasswordField } from "@/components/auth/auth-frame";
import { useCopy } from "@/lib/i18n";
import { AUTH_COPY } from "@/lib/i18n/messages/auth";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { safeNext } from "@scoutable/shared/lib/safe-next";
import { DEFAULT_NEXT, withNext } from "@/lib/with-next";
import { pendingInvitePath } from "@/lib/pending-invite";

type View = "choose" | "saved" | "request" | "sent";

/**
 * Every reset email links here with a one-time token_hash, whichever app
 * asked for it. The token is spent only when a new password is submitted,
 * so mail scanners that open links first can't use it up. Without a token
 * (or once it has expired) the page asks for an email and sends a new link.
 */
function ResetPasswordContent() {
  const searchParams = useSearchParams();
  const t = useCopy(AUTH_COPY);
  const [token] = useState(() => searchParams.get("token_hash"));
  // Read once: the address bar is cleaned below, query and all.
  const [next] = useState(() => safeNext(searchParams.get("next")));
  // Where "Continue" goes once the password is saved: `next`, else an invite
  // the account signed up for, else the playlists.
  const [landing, setLanding] = useState(DEFAULT_NEXT);
  const [view, setView] = useState<View>(token ? "choose" : "request");
  const [expired, setExpired] = useState(false);
  const [verified, setVerified] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Keep the token out of the address bar and the history once it's read.
  useEffect(() => {
    if (token) window.history.replaceState(null, "", window.location.pathname);
  }, [token]);

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const supabase = createClient();
    if (!verified && token) {
      const { error } = await supabase.auth.verifyOtp({ token_hash: token, type: "recovery" });
      if (error) {
        setLoading(false);
        if (error.code === "otp_expired" || error.status === 403) {
          setExpired(true);
          setView("request");
        } else {
          setError(error.message);
        }
        return;
      }
      setVerified(true);
    }
    const { data, error } = await supabase.auth.updateUser({ password });
    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }
    setLanding(next ?? pendingInvitePath(data.user) ?? DEFAULT_NEXT);
    setView("saved");
  }

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { error } = await createClient().auth.resetPasswordForEmail(email);
    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }
    setView("sent");
    setLoading(false);
  }

  if (view === "saved") {
    return (
      <div>
        <AuthHeading title={t.savedTitle} description={t.savedBody} />
        <Button asChild size="xl">
          <Link href={landing}>{t.continueWeb}</Link>
        </Button>
      </div>
    );
  }

  if (view === "sent") {
    return (
      <div>
        <AuthHeading title={t.inboxTitle} description={t.resetInboxBody(email)} />
        <Link href={withNext("/login", next)} className="text-callout font-semibold text-foreground underline-offset-4 hover:underline">
          {t.backToSignIn}
        </Link>
      </div>
    );
  }

  if (view === "request") {
    return (
      <>
        <AuthHeading title={t.resetTitle} description={expired ? t.resetExpired : t.resetLead} />
        <form onSubmit={sendLink} className="grid gap-3">
          <FieldGroup>
            <GroupField
              type="email"
              aria-label={t.email}
              placeholder={t.email}
              autoComplete="email"
              inputMode="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FieldGroup>
          <AuthError message={error} />
          <Button type="submit" size="xl" disabled={loading}>
            {loading && <Loader2 className="animate-spin" />}
            {t.sendLink}
          </Button>
        </form>
        <AuthSwitch question="" href={withNext("/login", next)} action={t.backToSignIn} />
      </>
    );
  }

  return (
    <>
      <AuthHeading title={t.chooseTitle} />
      <form onSubmit={savePassword} className="grid gap-3">
        <FieldGroup>
          <PasswordField
            aria-label={t.newPassword}
            placeholder={t.newPassword}
            autoComplete="new-password"
            required
            minLength={6}
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            showLabel={t.showPassword}
            hideLabel={t.hidePassword}
          />
        </FieldGroup>
        <AuthError message={error} />
        <Button type="submit" size="xl" disabled={loading}>
          {loading && <Loader2 className="animate-spin" />}
          {t.savePassword}
        </Button>
      </form>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordContent />
    </Suspense>
  );
}
