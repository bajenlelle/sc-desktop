/**
 * Telling a new account from a returning one after an Apple or Google
 * sign-in. Supabase creates the user when the provider's code is exchanged,
 * so an account whose `created_at` is a few minutes old at that moment was
 * made by this sign-in. Email signups don't need this: their form fires
 * `signed_up` itself.
 */

export type OauthProvider = "apple" | "google";

/** How long after `created_at` a sign-in still counts as the signup. */
export const NEW_ACCOUNT_WINDOW_MS = 5 * 60_000;

/** The auth server's clock may run a little ahead of the one reading it. */
const CLOCK_SKEW_MS = 60_000;

export function isNewAccount(
  createdAt: string | null | undefined,
  now: number = Date.now(),
  windowMs: number = NEW_ACCOUNT_WINDOW_MS,
): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  if (!Number.isFinite(created)) return false;
  const age = now - created;
  return age >= -CLOCK_SKEW_MS && age <= windowMs;
}

export function parseOauthProvider(value: string | null | undefined): OauthProvider | null {
  return value === "apple" || value === "google" ? value : null;
}

export interface OauthArrival {
  provider: OauthProvider;
  isNew: boolean;
}

/** The web callback's short-lived note to the page it redirects to: "apple:new", "google:returning". */
export function formatOauthArrival(provider: OauthProvider, isNew: boolean): string {
  return `${provider}:${isNew ? "new" : "returning"}`;
}

export function parseOauthArrival(value: string | null | undefined): OauthArrival | null {
  if (!value) return null;
  const parts = value.split(":");
  if (parts.length !== 2) return null;
  const provider = parseOauthProvider(parts[0]);
  if (!provider) return null;
  if (parts[1] === "new") return { provider, isNew: true };
  if (parts[1] === "returning") return { provider, isNew: false };
  return null;
}
