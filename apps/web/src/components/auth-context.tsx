"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { getMyProfile, getMyOrgs } from "@/lib/profile-db";
import { touchThisDevice } from "@/lib/device-registry";
import { isLeaving } from "@/lib/sign-out";
import { takeOauthArrival, takeSignupConfirmed } from "@/lib/signup-confirmed";
import type { UserProfile, OrgMembership, OrgPlanTier } from "@scoutable/shared/types/org";
import { sortOrgsClubFirst, isPlayerOnly as derivePlayerOnly } from "@scoutable/shared/lib/orgs";
import { keepIfSame } from "@scoutable/shared/lib/keep-if-same";
import {
  aliasUser,
  enablePersistentTracking,
  getStashedAttribution,
  identifyUser,
  resetUser,
  trackEvent,
} from "@/lib/analytics";

const ACTIVE_ORG_KEY = "scoutable_active_org_id";

/**
 * Persist the space choice from outside the provider — used by the /join
 * page (public route group, no AuthProvider) so a freshly joined org is the
 * active space after the post-join reload.
 */
export function setStoredActiveOrg(orgId: string) {
  localStorage.setItem(ACTIVE_ORG_KEY, orgId);
}

/** Skip the focus-triggered refetch if the org snapshot is younger than this. */
const FOCUS_REFRESH_MIN_MS = 30_000;
/** How the post-upgrade poll paces itself: every 3s, give up after 60s. */
const PLAN_POLL_INTERVAL_MS = 3_000;
const PLAN_POLL_TIMEOUT_MS = 60_000;

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  profile: UserProfile | null;
  profileLoading: boolean;
  myOrgs: OrgMembership[];
  /** @deprecated Use myOrgs */
  secondaryOrgs: OrgMembership[];
  activeOrgId: string | null;
  activeOrg: OrgMembership | null;
  activeOrgRole: OrgMembership['role'] | null;
  activeOrgPlan: OrgPlanTier;
  activeOrgIsPersonal: boolean;
  /**
   * True when the user's only club-org roles are `player` (and they belong
   * to at least one club org). Player-only users get the two-destination
   * nav (My Playlists / My Highlights) instead of the space switcher —
   * tenancy is a coach/admin concept.
   */
  isPlayerOnly: boolean;
  /**
   * True when the device gate is up: the last touch_device came back
   * `blocked` (account at its device cap and this browser holds no slot).
   * DeviceGate swaps the page content for the resolve screen while set.
   */
  deviceBlocked: boolean;
  /** Re-touch this device; clears deviceBlocked when a slot has freed up. */
  retryDeviceGate: () => Promise<void>;
  setActiveOrg: (orgId: string) => void;
  reloadProfile: () => Promise<void>;
  /**
   * Call when the user is sent off to Stripe (checkout or billing portal).
   * The plan-tier write happens via an async webhook, so this polls the org
   * snapshot until the active org's tier changes or a timeout passes —
   * without it, plan-gated UI stays on the old tier until a full reload.
   */
  expectPlanChange: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  profile: null,
  profileLoading: true,
  myOrgs: [],
  secondaryOrgs: [],
  activeOrgId: null,
  activeOrg: null,
  activeOrgRole: null,
  activeOrgPlan: 'free',
  activeOrgIsPersonal: false,
  isPlayerOnly: false,
  deviceBlocked: false,
  retryDeviceGate: async () => {},
  setActiveOrg: () => {},
  reloadProfile: async () => {},
  expectPlanChange: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [myOrgs, setMyOrgs] = useState<OrgMembership[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);
  const [deviceBlocked, setDeviceBlocked] = useState(false);

  // Refs mirror state so effect-scoped listeners and the poll never read
  // stale closures.
  const userRef = useRef<User | null>(null);
  const lastLoadedAtRef = useRef(0);
  /** User whose profile boot already succeeded: dedupes the SIGNED_IN supabase-js re-emits on every tab refocus. */
  const bootedUserIdRef = useRef<string | null>(null);
  const planPollRef = useRef<number | null>(null);
  const activeOrgSnapshotRef = useRef<{ orgId: string; planTier: OrgPlanTier } | null>(null);

  function resolveActiveOrg(orgs: OrgMembership[]): string | null {
    if (orgs.length === 0) return null;
    const stored = typeof window !== "undefined" ? localStorage.getItem(ACTIVE_ORG_KEY) : null;
    if (stored && orgs.some((o) => o.orgId === stored)) return stored;
    return orgs[0].orgId;
  }

  const setActiveOrg = useCallback((orgId: string) => {
    setStoredActiveOrg(orgId);
    setActiveOrgIdState(orgId);
  }, []);

  /**
   * Silent loads (focus refetch, upgrade poll) don't toggle profileLoading —
   * they'd flash loading UI — and keep the current snapshot on failure rather
   * than wiping the session over a transient network error.
   */
  async function loadProfile(userId: string, opts?: { silent?: boolean }): Promise<OrgMembership[] | null> {
    if (!opts?.silent) setProfileLoading(true);
    lastLoadedAtRef.current = Date.now();
    try {
      const [p, rawOrgs] = await Promise.all([getMyProfile(userId), getMyOrgs()]);
      // Without a stored choice resolveActiveOrg falls back to orgs[0] — a
      // club space is always the more useful default than the personal one.
      const orgs = sortOrgsClubFirst(rawOrgs);
      // Unchanged rows keep their identity, so a background refresh that
      // found nothing new re-renders nothing.
      setProfile((prev) => keepIfSame(prev, p));
      setMyOrgs((prev) => keepIfSame(prev, orgs));
      setActiveOrgIdState(resolveActiveOrg(orgs));
      if (!opts?.silent) bootedUserIdRef.current = userId;
      // Merge profile-level traits once loaded (role isn't known at SIGNED_IN
      // time) — mirrors the desktop app's two-stage identify.
      if (!opts?.silent) {
        identifyUser(userId, {
          declared_role: p?.declaredRole,
          plan_tier: orgs.find((o) => o.isPersonal)?.planTier,
        });
      }
      return orgs;
    } catch (err) {
      console.error("[auth] loadProfile failed:", err);
      if (!opts?.silent) {
        setProfile(null);
        setMyOrgs([]);
        setActiveOrgIdState(null);
      }
      return null;
    } finally {
      if (!opts?.silent) setProfileLoading(false);
    }
  }

  const stopPlanPoll = useCallback(() => {
    if (planPollRef.current !== null) {
      window.clearInterval(planPollRef.current);
      planPollRef.current = null;
    }
  }, []);

  const expectPlanChange = useCallback(() => {
    const u = userRef.current;
    if (!u) return;
    const baseline = activeOrgSnapshotRef.current;
    stopPlanPoll();
    const deadline = Date.now() + PLAN_POLL_TIMEOUT_MS;
    planPollRef.current = window.setInterval(async () => {
      if (Date.now() > deadline || userRef.current?.id !== u.id) {
        stopPlanPoll();
        return;
      }
      const orgs = await loadProfile(u.id, { silent: true });
      if (!orgs) return;
      const org = baseline ? orgs.find((o) => o.orgId === baseline.orgId) : orgs[0];
      if (org && org.planTier !== (baseline?.planTier ?? "free")) stopPlanPoll();
    }, PLAN_POLL_INTERVAL_MS);
  }, [stopPlanPoll]);

  // Returning to the tab is the cue that something (an upgrade in the Stripe
  // tab, a change on another device) may have happened while we were away.
  // Throttled so plain tab-switching doesn't refetch.
  useEffect(() => {
    const maybeRefresh = () => {
      const u = userRef.current;
      if (!u) return;
      if (Date.now() - lastLoadedAtRef.current < FOCUS_REFRESH_MIN_MS) return;
      loadProfile(u.id, { silent: true });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") maybeRefresh();
    };
    window.addEventListener("focus", maybeRefresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", maybeRefresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => stopPlanPoll, [stopPlanPoll]);

  useEffect(() => {
    const supabase = createClient();
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      // Signing out replaces the page (lib/sign-out.ts). Clearing the state
      // first would re-render the signed-in page without a user on the way.
      if (event === "SIGNED_OUT" && isLeaving()) {
        trackEvent("signed_out");
        resetUser();
        stopPlanPoll();
        userRef.current = null;
        return;
      }
      // A token refresh or refocus hands out a new user object with the same
      // contents; keeping the old one spares every consumer a re-render.
      const nextUser = keepIfSame(userRef.current, session?.user ?? null);
      setUser(nextUser);
      userRef.current = nextUser;

      if (session?.user && (event === "INITIAL_SESSION" || event === "SIGNED_IN")) {
        // supabase-js re-emits SIGNED_IN whenever the tab becomes visible
        // again. Booting there flipped profileLoading, and every page keyed on
        // it read everything again (the editor dropped what it held). Boot
        // once per user, as the desktop does; the throttled focus listener
        // above keeps the profile fresh after that.
        if (bootedUserIdRef.current === session.user.id) {
          setLoading(false);
          return;
        }
        if (event === "SIGNED_IN") {
          enablePersistentTracking();
          identifyUser(session.user.id, { email: session.user.email });
          // Stitch the landing page's anonymous person (?ph_did=) to this
          // user — once; alias is idempotent-ish but no need to repeat.
          const phDid = getStashedAttribution().ph_did;
          if (phDid) aliasUser(phDid);
          trackEvent("signed_in");
        }
        // Arrived from the email link: the session came in cookies, so there
        // was no SIGNED_IN above. Mark the new account's first session.
        const confirmedVia = takeSignupConfirmed();
        if (confirmedVia) {
          enablePersistentTracking();
          identifyUser(session.user.id, { email: session.user.email });
          trackEvent("signup_confirmed", { via: confirmedVia });
        }
        // Back from Apple or Google: the same cookie-borne session. The
        // landing's ?ph_did= is still in this tab's sessionStorage, so the
        // new account is stitched to the visit that brought it.
        const arrival = takeOauthArrival();
        if (arrival) {
          enablePersistentTracking();
          identifyUser(session.user.id, { email: session.user.email });
          const attribution = getStashedAttribution();
          if (attribution.ph_did) aliasUser(attribution.ph_did);
          if (arrival.isNew) {
            trackEvent("signed_up", { provider: arrival.provider, surface: "web", ...attribution });
            // The provider has already verified the address.
            trackEvent("signup_confirmed", { via: arrival.provider });
          } else {
            trackEvent("signed_in", { provider: arrival.provider });
          }
        }
        // Fire-and-forget: the gate flips on asynchronously; profile loading
        // never waits on registry plumbing.
        void touchThisDevice().then((v) => {
          if (v?.status === "blocked") {
            setDeviceBlocked(true);
            trackEvent("device_gate_hit", { active_count: v.activeCount, cap: v.cap });
          }
        });
        loadProfile(session.user.id);
      } else if (event === "SIGNED_OUT" || (!session?.user && event === "INITIAL_SESSION")) {
        bootedUserIdRef.current = null;
        if (event === "SIGNED_OUT") {
          trackEvent("signed_out");
          resetUser();
        }
        stopPlanPoll();
        setDeviceBlocked(false);
        setProfile(null);
        setMyOrgs([]);
        setActiveOrgIdState(null);
        setProfileLoading(false);
      }

      setLoading(false);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const activeOrg = myOrgs.find((o) => o.orgId === activeOrgId) ?? myOrgs[0] ?? null;
  const activeOrgRole = activeOrg?.role ?? null;
  const activeOrgPlan: OrgPlanTier = activeOrg?.planTier ?? 'free';
  const activeOrgIsPersonal = activeOrg?.isPersonal ?? false;
  const isPlayerOnly = derivePlayerOnly(myOrgs);

  // expectPlanChange's baseline: whatever org/tier the user was on when they
  // clicked upgrade.
  activeOrgSnapshotRef.current = activeOrg
    ? { orgId: activeOrg.orgId, planTier: activeOrg.planTier }
    : null;

  // loadProfile is redeclared every render, so route reloadProfile through a
  // ref to keep it stable — otherwise the memo below would be defeated by a
  // fresh closure on every render. Synced in an effect rather than during
  // render (refs must not be written while rendering); the initial value
  // already covers any call made before the first flush.
  const loadProfileRef = useRef(loadProfile);
  useEffect(() => {
    loadProfileRef.current = loadProfile;
  });
  const reloadProfile = useCallback(async () => {
    const u = userRef.current;
    if (u) await loadProfileRef.current(u.id);
  }, []);

  const retryDeviceGate = useCallback(async () => {
    const v = await touchThisDevice();
    if (v?.status === "ok") setDeviceBlocked(false);
  }, []);

  // Memoized because every consumer in the app re-renders when this object's
  // identity changes. The focus/visibility refresh calls setMyOrgs with a
  // fresh array every 30s, which previously re-rendered the entire tree.
  const value = useMemo(
    () => ({
      user,
      loading,
      profile,
      profileLoading,
      myOrgs,
      secondaryOrgs: myOrgs,
      activeOrgId,
      activeOrg,
      activeOrgRole,
      activeOrgPlan,
      activeOrgIsPersonal,
      isPlayerOnly,
      deviceBlocked,
      retryDeviceGate,
      setActiveOrg,
      reloadProfile,
      expectPlanChange,
    }),
    [
      user, loading, profile, profileLoading, myOrgs, activeOrgId, activeOrg,
      activeOrgRole, activeOrgPlan, activeOrgIsPersonal, isPlayerOnly,
      deviceBlocked, retryDeviceGate, setActiveOrg, reloadProfile, expectPlanChange,
    ],
  );

  return (
    <AuthContext.Provider
      value={value}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
