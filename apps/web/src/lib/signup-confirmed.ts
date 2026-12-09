/**
 * The email link confirms the account on the server (/auth/confirm, or
 * /auth/callback for the PKCE link), so the browser gets its session from
 * cookies and never sees a SIGNED_IN. The route leaves this short-lived,
 * readable cookie; auth-context fires `signup_confirmed` on the first boot
 * that finds it, then deletes it.
 */
export const SIGNUP_CONFIRMED_COOKIE = "sc-signup-confirmed";

/** Set on a redirect response: the link type that confirmed (signup, email, …). */
export const signupConfirmedCookie = (via: string) => ({
  name: SIGNUP_CONFIRMED_COOKIE,
  value: via,
  path: "/",
  maxAge: 600,
  sameSite: "lax" as const,
  secure: true,
  httpOnly: false,
});

/** Browser: the link type, read once and cleared; null when there was none. */
export function takeSignupConfirmed(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${SIGNUP_CONFIRMED_COOKIE}=([^;]*)`));
  if (!match) return null;
  document.cookie = `${SIGNUP_CONFIRMED_COOKIE}=; path=/; max-age=0; samesite=lax; secure`;
  return decodeURIComponent(match[1]);
}
