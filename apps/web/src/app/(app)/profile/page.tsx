"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { motion } from "framer-motion";
import posthog from "posthog-js";
import { toast } from "sonner";
import { ArrowUpRight, Laptop, Loader2, LogOut, MessageSquarePlus } from "lucide-react";
import type { OrgContext } from "@scoutable/shared/types/org";
import type { Lang } from "@scoutable/shared/lib/lang";
import { orgPlanLabel, type ImportQuota } from "@scoutable/shared/lib/plan-tier";
import { activePass, formatKronor, seasonLabel } from "@scoutable/shared/lib/player-access";
import { getMyPlayer, type MyPlayer } from "@scoutable/shared/lib/my-player-db";
import { fetchPlayerPhotos } from "@scoutable/shared/lib/player-photos";
import { choiceFor } from "@scoutable/shared/lib/league-teams";
import { sortOrgsClubFirst } from "@scoutable/shared/lib/orgs";
import { useAuth } from "@/components/auth-context";
import { DeleteAccountDialog } from "@/components/delete-account-dialog";
import { DevicesCard } from "@/components/devices-card";
import { MarketingEmailToggle } from "@/components/marketing-email-toggle";
import { MyTeamCard } from "@/components/my-team-card";
import { PlayerAvatar } from "@/components/my-games/player-avatar";
import { ReportProblemDialog } from "@/components/report-problem-dialog";
import { TeamCrest } from "@/components/team-picker";
import { ThemePicker } from "@/components/theme-picker";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { DESKTOP_APP_URL } from "@/components/shell/sidebar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { GroupFooter, GroupedList, GroupRow } from "@/components/ui/group";
import { SectionLabel } from "@/components/ui/hairline-list";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { createClient } from "@/lib/supabase/client";
import { signOutAndLeave } from "@/lib/sign-out";
import { getOrgContext, updateMyProfile, uploadAvatar, getSubscriptionStatus } from "@/lib/profile-db";
import { trackEvent } from "@/lib/analytics";
import { usePlayerAccess } from "@/lib/use-player-access";
import { useMyTeam } from "@/lib/my-team";
import { useCopy, useLang } from "@/lib/i18n";
import { PROFILE_COPY } from "@/lib/i18n/messages/profile";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";

// Query params must precede the fragment or the browser drops them.
const PRICING_URL_BASE = "https://scoutable.se/pricing";

/** Each language named in itself, so whoever reads the other one still finds theirs. */
const LANG_OPTIONS: { value: Lang; label: string }[] = [
  { value: "sv", label: "Svenska" },
  { value: "en", label: "English" },
];

type SubStatus = {
  isActive: boolean;
  status: string | null;
  plan: string | null;
  currentPeriodEnd: string | null;
};

export default function ProfilePage() {
  const { user, activeOrgId, activeOrgRole, activeOrgPlan, activeOrgIsPersonal, expectPlanChange, myOrgs } = useAuth();
  const { theme, setTheme } = useTheme();
  const { lang, setLang } = useLang();
  const t = useCopy(PROFILE_COPY);
  const reduced = useReducedMotionSafe();
  const { choices } = useMyTeam();

  const [ctx, setCtx] = useState<OrgContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sub, setSub] = useState<SubStatus | null>(null);
  const [importQuota, setImportQuota] = useState<ImportQuota | null>(null);
  const [loadingPortal, setLoadingPortal] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [leaguePlayer, setLeaguePlayer] = useState<{ player: MyPlayer; photoKey: string | null } | null>(null);
  const { access: playerAccess } = usePlayerAccess();

  const [fullName, setFullName] = useState("");
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const formatDate = (iso: string | null): string | null =>
    iso ? new Date(iso).toLocaleDateString(t.locale, { day: "numeric", month: "long", year: "numeric" }) : null;

  async function load() {
    setLoading(true);
    setSub(null);
    setImportQuota(null);
    try {
      const [context, subStatus] = await Promise.all([
        getOrgContext(),
        activeOrgIsPersonal ? getSubscriptionStatus() : Promise.resolve(null),
      ]);
      setCtx(context);
      setSub(subStatus);
      setFullName(context.profile.fullName ?? "");
      setAvatarPreview(context.profile.avatarUrl ?? null);

      if (activeOrgIsPersonal && activeOrgId) {
        // Server owns the numbers (tier base + campaign grants).
        const supabase = createClient();
        const { data } = await supabase.rpc("get_import_quota", { p_org_id: activeOrgId });
        const q = data as Record<string, unknown> | null;
        setImportQuota(
          q && q.limit != null
            ? {
                tier: q.tier as ImportQuota["tier"],
                window: q.window as ImportQuota["window"],
                baseLimit: q.base_limit as number,
                bonus: (q.bonus as number) ?? 0,
                limit: q.limit as number,
                used: q.used as number,
                remaining: q.remaining as number,
              }
            : null,
        );
      }
    } catch {
      toast.error(t.loadFailed);
    } finally {
      setLoading(false);
    }
  }

  // Depend on activeOrgIsPersonal too: useAuth() populates activeOrgId first
  // and the isPersonal flag a tick later, and the load() ternary needs the
  // flag to decide whether to fetch the Stripe sub. Without this dep the
  // Manage-subscription button stays hidden for Rookie/Pro users.
  // Skip when signed out: sign-out (local or from another device) collapses
  // auth state while this page is still mounted, and reloading with a dead
  // session would toast "Failed to load profile" mid-redirect.
  useEffect(() => {
    if (!user) return;
    load();
  }, [user?.id, activeOrgId, activeOrgIsPersonal]);

  // A player who has picked themself in the league's roster (Your games) is
  // shown as the league shows them: their photo, name and shirt number.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const supabase = createClient();
    getMyPlayer(supabase)
      .then(async (player) => {
        if (!player || cancelled) return;
        const photos = await fetchPlayerPhotos(supabase, [player.personId]).catch(() => new Map<string, string>());
        if (!cancelled) setLeaguePlayer({ player, photoKey: photos.get(player.personId) ?? null });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);

  function handleAvatarFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error(t.photoTooBig);
      return;
    }
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  }

  async function handleSaveProfile() {
    setSaving(true);
    try {
      let avatarUrl: string | undefined;
      if (avatarFile) avatarUrl = await uploadAvatar(avatarFile);
      await updateMyProfile({ fullName, ...(avatarUrl ? { avatarUrl } : {}) });
      toast.success(t.saved);
      setAvatarFile(null);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword() {
    if (!user?.email) return;
    const supabase = createClient();
    await supabase.auth.resetPasswordForEmail(user.email);
    toast.success(t.resetSent);
  }

  async function handleManageSubscription() {
    setLoadingPortal(true);
    try {
      const res = await fetch("/api/billing-portal", { method: "POST" });
      const { url, error } = await res.json();
      if (error) {
        toast.error(error);
        return;
      }
      if (url) window.location.href = url;
    } catch {
      toast.error(t.portalFailed);
    } finally {
      setLoadingPortal(false);
    }
  }

  /**
   * Anyone with a live subscription changes plans in the Stripe portal —
   * Checkout would open a second subscription alongside the first and bill
   * them twice. Only users without one go to the pricing page.
   *
   * The email rides along so Checkout can lock the address field to the
   * account's own, which is what the webhook matches on.
   */
  function handleUpgrade() {
    if (sub?.isActive) {
      trackEvent("upgrade_clicked", { source: "profile", has_subscription: true });
      void handleManageSubscription();
      return;
    }
    trackEvent("upgrade_clicked", { source: "profile", has_subscription: false });
    const email = user?.email;
    // ph_did links the pricing page's anonymous PostHog person back to this
    // account.
    const params = new URLSearchParams();
    if (email) params.set("email", email);
    if (posthog.__loaded) params.set("ph_did", posthog.get_distinct_id());
    const qs = params.toString();
    const url = qs ? `${PRICING_URL_BASE}?${qs}` : PRICING_URL_BASE;
    window.open(url, "_blank");
    // Checkout runs in the new tab while this one stays mounted (unlike the
    // portal path, which navigates away and remounts fresh on return) — so
    // poll for the webhook's tier write.
    expectPlanChange();
  }

  if (loading) {
    return (
      <Page width="narrow">
        <Toolbar title={t.title} />
        <PageContent>
          <div className="flex h-64 items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        </PageContent>
      </Page>
    );
  }

  if (!ctx) {
    return (
      <Page width="narrow">
        <Toolbar title={t.title} />
        <PageContent>
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-title-3">{t.loadFailed}</p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setLoading(true);
                void load();
              }}
            >
              {t.tryAgain}
            </Button>
          </div>
        </PageContent>
      </Page>
    );
  }

  const profile = ctx.profile;
  const displayRole = activeOrgRole ?? profile.role;
  const initials = (fullName || user?.email || "?").slice(0, 2).toUpperCase();
  const activeOrg = ctx.myOrgs.find((o) => o.orgId === activeOrgId) ?? null;
  const activeOrgTeams = activeOrgId ? ctx.myTeams.filter((tm) => tm.orgId === activeOrgId) : [];
  // Managing a club is staff-only; players get the same row read-only.
  const canManageActiveOrg =
    !!activeOrg && !activeOrg.isPersonal && (activeOrg.role === "coach" || activeOrg.role === "admin");
  // Moving content only goes from the personal space into a club you staff.
  const canMoveToClub = ctx.myOrgs.some((o) => !o.isPersonal && (o.role === "coach" || o.role === "admin"));

  // The league team the player named in "Your team", club spaces first.
  const myTeam =
    sortOrgsClubFirst(myOrgs)
      .map((o) => choiceFor(choices, o.orgId)?.team ?? null)
      .find((team) => team !== null) ?? null;

  const planLabel = orgPlanLabel(activeOrgPlan);
  const isTrialing = sub?.status === "trialing";
  const isFreeOrRookie = activeOrgPlan === "free" || activeOrgPlan === "rookie";
  const periodDate = formatDate(sub?.currentPeriodEnd ?? null);
  // Usage only for personal spaces on limited plans (free / rookie); club
  // spaces have no limit and don't show the count.
  // Player passes (sales on): a Free personal space shows its games below
  // instead of the import meter, and only Pro is offered as an upgrade here
  // (single games are bought in the desktop app; an existing season pass still shows).
  const playerMode = !!playerAccess?.enabled && activeOrgIsPersonal && activeOrgPlan === "free";
  const pass = playerAccess ? activePass(playerAccess) : null;
  const showUsage = activeOrgIsPersonal && importQuota !== null && !playerMode;
  const usageRatio = importQuota?.limit ? importQuota.used / importQuota.limit : 0;
  const usageAtCap = showUsage && (importQuota!.remaining ?? 0) <= 0;
  // Lifetime pools are small (Free = 3): warn from 65% so 2-of-3 shows amber.
  const usageWarn =
    showUsage && !usageAtCap && usageRatio >= (importQuota!.window === "lifetime" ? 0.65 : 0.8);

  // Plan and usage as one sentence.
  const planSentence = activeOrgIsPersonal
    ? [
        isTrialing ? t.planTrial(planLabel) : t.planPersonal(planLabel),
        periodDate ? (isTrialing ? t.trialEnds(periodDate) : t.renews(periodDate)) : null,
      ]
        .filter(Boolean)
        .join(" ")
    : t.planClub(planLabel, activeOrg?.orgName ?? "");
  const usageSentence = showUsage
    ? importQuota!.window === "lifetime"
      ? t.importsLifetime(importQuota!.remaining ?? 0, importQuota!.limit ?? 0)
      : t.importsMonthly(importQuota!.remaining ?? 0, importQuota!.limit ?? 0)
    : null;

  const headerName = leaguePlayer?.player.name || fullName || user?.email?.split("@")[0] || "—";
  const leagueNumber = leaguePlayer?.player.number ?? null;
  const headerMeta = leaguePlayer
    ? [myTeam?.name, myTeam?.leagueName, leagueNumber ? t.number(leagueNumber) : null]
    : [
        !activeOrgIsPersonal || profile.isPlatformAdmin ? t.role(displayRole, profile.isPlatformAdmin) : null,
        activeOrg && !activeOrg.isPersonal ? activeOrg.orgName : null,
      ];

  const accountAvatar = (size: string, fallbackText: string) => (
    <Avatar className={size}>
      {avatarPreview && <AvatarImage src={avatarPreview} alt="" className="object-cover" />}
      <AvatarFallback className={cn("bg-fill-2 font-semibold text-foreground", fallbackText)}>{initials}</AvatarFallback>
    </Avatar>
  );

  return (
    <Page width="narrow">
      <Toolbar title={t.title} />
      <PageContent className="space-y-8">
        {/* ── Identity: the league's picture of the player when there is one ── */}
        <motion.div
          initial={reduced ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={springs.gentle}
          className="flex items-center gap-4"
        >
          {leaguePlayer ? (
            <PlayerAvatar photoKey={leaguePlayer.photoKey} number={leagueNumber} name={leaguePlayer.player.name} size={88} />
          ) : (
            <button
              type="button"
              className="group relative size-20 shrink-0 rounded-full outline-none transition-transform duration-150 active:scale-95 focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              onClick={() => fileInputRef.current?.click()}
              aria-label={t.changePhoto}
            >
              {accountAvatar("size-20", "text-xl")}
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/0 text-callout font-medium text-white opacity-0 transition-[background-color,opacity] duration-150 group-hover:bg-black/30 group-hover:opacity-100">
                {t.edit}
              </span>
            </button>
          )}
          <div className="min-w-0">
            <h1 className="font-[family-name:var(--font-display)] text-[34px] leading-[0.95] font-extrabold tracking-[-0.01em] text-foreground [font-stretch:72%] [overflow-wrap:anywhere]">
              {headerName}
            </h1>
            {headerMeta.some(Boolean) && (
              <p className="mt-1.5 flex items-center gap-1.5 text-callout text-muted-foreground">
                {leaguePlayer && myTeam && <TeamCrest team={myTeam} size={18} />}
                <span className="min-w-0">{headerMeta.filter(Boolean).join(" · ")}</span>
              </p>
            )}
          </div>
        </motion.div>
        <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFileChange} />

        {/* ── Plan and usage: one sentence, the upgrade a quiet row under it ── */}
        <section>
          <SectionLabel title={t.planHeader} />
          <GroupedList>
            <p className="px-4 py-3 text-sm text-foreground">
              {planSentence}
              {usageSentence && (
                <>
                  {" "}
                  <span
                    className={cn(
                      "nums",
                      usageAtCap ? "font-medium text-destructive" : usageWarn ? "font-medium text-warning" : undefined,
                    )}
                  >
                    {usageSentence}
                  </span>
                </>
              )}
            </p>
            {activeOrgIsPersonal && sub?.isActive && (
              <GroupRow
                label={loadingPortal ? t.opening : t.manageSubscription}
                trailing={loadingPortal ? <Loader2 className="size-4 animate-spin" /> : <ArrowUpRight className="size-4" />}
                onClick={() => void handleManageSubscription()}
                disabled={loadingPortal}
              />
            )}
            {activeOrgIsPersonal && isFreeOrRookie && (
              <GroupRow
                label={playerMode ? t.upgradePlayer : t.upgradeCoach}
                description={playerMode ? t.upgradePlayerHint : t.upgradeCoachHint}
                trailing={<ArrowUpRight className="size-4" />}
                onClick={handleUpgrade}
                disabled={loadingPortal}
              />
            )}
          </GroupedList>
          {showUsage && (
            <GroupFooter>{importQuota!.window === "lifetime" ? t.lifetimeNote : t.monthlyNote}</GroupFooter>
          )}
        </section>

        {playerMode && playerAccess && (
          <section>
            <SectionLabel title={t.gamesHeader} />
            <GroupedList>
              {pass && (
                <GroupRow label={t.seasonPass(seasonLabel(pass.seasonId))} description={`${pass.teamName} · ${pass.leagueName}`} />
              )}
              <GroupRow
                label={t.freeGames}
                trailing={<span className="nums">{t.leftOf(playerAccess.trialLeft, playerAccess.trialGames)}</span>}
              />
              {playerAccess.purchases.some((p) => p.kind === "single_game") && (
                <GroupRow label={t.boughtGames} trailing={<span className="nums">{t.left(playerAccess.singlesLeft)}</span>} />
              )}
              {playerAccess.purchases.map((p) => (
                <GroupRow
                  key={p.id}
                  label={t.purchase(p.kind, p.quantity)}
                  description={[
                    formatDate(p.createdAt),
                    p.source === "admin" ? t.addedByScoutable : formatKronor(p.amountTotal),
                    p.status === "refunded" ? t.refunded : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    p.receiptUrl ? (
                      <a href={p.receiptUrl} target="_blank" rel="noreferrer" className="font-medium text-foreground underline-offset-2 hover:underline">
                        {t.receipt}
                      </a>
                    ) : undefined
                  }
                />
              ))}
            </GroupedList>
            <GroupFooter>{t.gamesFooter}</GroupFooter>
          </section>
        )}

        <MyTeamCard />

        {/* ── The active club, read-only for players ── */}
        {activeOrg && !activeOrg.isPersonal && (
          <section>
            <SectionLabel title={t.clubHeader} />
            <GroupedList>
              <div className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] leading-snug font-semibold text-foreground [overflow-wrap:anywhere]">{activeOrg.orgName}</p>
                  <p className="mt-0.5 text-callout text-muted-foreground">
                    {[t.role(activeOrg.role), activeOrg.isNtOrg ? "NT" : null, ...activeOrgTeams.map((tm) => tm.name)]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                {canManageActiveOrg && (
                  <Button variant="ghost" size="sm" className="shrink-0" asChild>
                    <Link href="/organization">{t.manage}</Link>
                  </Button>
                )}
              </div>
            </GroupedList>
          </section>
        )}

        {canMoveToClub && (
          <section>
            <SectionLabel title={t.personalSpaceHeader} />
            <GroupedList>
              <GroupRow
                label={t.moveToClub}
                description={t.moveToClubBody}
                trailing={
                  <Button variant="ghost" size="sm" asChild>
                    <Link href="/profile/move-to-club">{t.chooseContent}</Link>
                  </Button>
                }
              />
            </GroupedList>
          </section>
        )}

        {/* ── About you ── */}
        <section>
          <SectionLabel title={t.personalHeader} />
          <GroupedList>
            <div className="flex min-h-11 items-center gap-4 px-4 py-2">
              <Label htmlFor="full-name" className="w-20 shrink-0 text-sm text-muted-foreground">
                {t.fullName}
              </Label>
              <Input
                id="full-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={t.namePlaceholder}
                className="h-8"
              />
            </div>
            <div className="flex min-h-12 items-center gap-3 px-4 py-2">
              {accountAvatar("size-9", "text-xs")}
              <div className="min-w-0 flex-1">
                <p className="text-sm text-foreground">{t.photo}</p>
                <p className="text-callout text-muted-foreground">{t.photoHint}</p>
              </div>
              <Button variant="ghost" size="sm" className="shrink-0" onClick={() => fileInputRef.current?.click()}>
                {t.changePhotoButton}
              </Button>
            </div>
            <div className="flex justify-end px-4 py-2.5">
              <Button size="sm" onClick={handleSaveProfile} disabled={saving}>
                {saving && <Loader2 className="animate-spin" />}
                {t.save}
              </Button>
            </div>
          </GroupedList>
        </section>

        {/* ── Account ── */}
        <section>
          <SectionLabel title={t.accountHeader} />
          <GroupedList>
            <GroupRow label={t.email} description={<span className="block truncate">{user?.email ?? ""}</span>} />
            <GroupRow
              label={t.password}
              description={t.passwordHint}
              trailing={
                <Button variant="ghost" size="sm" onClick={handleChangePassword}>
                  {t.changePassword}
                </Button>
              }
            />
            <MarketingEmailToggle />
          </GroupedList>
        </section>

        {/* ── Language and appearance: the language is this browser's (a
               cookie); the theme follows the account to every app. ── */}
        <section>
          <SectionLabel title={t.displayHeader} />
          <GroupedList>
            <div className="flex min-h-11 items-center gap-4 px-4 py-2.5">
              <span className="min-w-0 flex-1 text-sm text-foreground">{t.language}</span>
              <SegmentedControl aria-label={t.language} value={lang} onValueChange={setLang} options={LANG_OPTIONS} />
            </div>
            {/* Beside its label from sm; under it, full width, on a phone. */}
            <div className="flex min-h-11 flex-col gap-3 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm text-foreground">{t.appearance}</span>
                <span className="text-callout text-muted-foreground">{t.appearanceHint}</span>
              </div>
              <SegmentedControl
                aria-label={t.appearance}
                className="max-sm:w-full max-sm:[&>button]:flex-1"
                value={(theme as "system" | "light" | "dark" | undefined) ?? "system"}
                onValueChange={(v) => setTheme(v)}
                options={[
                  { value: "system", label: t.system },
                  { value: "light", label: t.light },
                  { value: "dark", label: t.dark },
                ]}
              />
            </div>
            <div className="px-4 py-3">
              <p className="mb-3 text-sm text-foreground">{t.theme}</p>
              <ThemePicker />
            </div>
          </GroupedList>
          <GroupFooter>{t.themeFooter}</GroupFooter>
        </section>

        <DevicesCard />

        {/* ── Help: beside the sidebar these live in its account menu ── */}
        <section className="lg:hidden">
          <SectionLabel title={t.helpHeader} />
          <GroupedList>
            <GroupRow leading={<MessageSquarePlus />} label={t.sendFeedback} onClick={() => setFeedbackOpen(true)} chevron />
            <a
              href={DESKTOP_APP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm text-foreground outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection"
            >
              <Laptop className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1">{t.getDesktopApp}</span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground/60" />
            </a>
          </GroupedList>
        </section>
        <ReportProblemDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />

        <GroupedList>
          <GroupRow onClick={() => void signOutAndLeave()}>
            <LogOut className="size-4 shrink-0 text-muted-foreground" />
            {/* One string, not text plus an email node: see lib/sign-out.ts. */}
            <span className="flex-1 text-sm text-foreground">{user?.email ? t.signOutOf(user.email) : t.signOut}</span>
          </GroupRow>
        </GroupedList>

        <section>
          <SectionLabel title={t.deleteHeader} />
          <GroupedList>
            <GroupRow
              label={t.deleteRow}
              description={t.deleteRowBody}
              trailing={
                <DeleteAccountDialog
                  email={user?.email ?? ""}
                  trigger={
                    <Button variant="ghost" size="sm" className="shrink-0 text-destructive hover:bg-destructive/10">
                      {t.deleteButton}
                    </Button>
                  }
                />
              }
            />
          </GroupedList>
        </section>
      </PageContent>
    </Page>
  );
}
