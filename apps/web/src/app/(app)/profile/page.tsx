"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import posthog from "posthog-js";
import { toast } from "sonner";
import { ArrowUpRight, Laptop, Loader2, LogOut, MessageSquarePlus } from "lucide-react";
import type { OrgContext } from "@scoutable/shared/types/org";
import type { Lang } from "@scoutable/shared/lib/lang";
import { orgPlanLabel, type ImportQuota } from "@scoutable/shared/lib/plan-tier";
import { activePass, formatKronor, seasonLabel } from "@scoutable/shared/lib/player-access";
import { choiceFor, teamRoleIn } from "@scoutable/shared/lib/league-teams";
import { sortOrgsClubFirst } from "@scoutable/shared/lib/orgs";
import { useAuth } from "@/components/auth-context";
import { DeleteAccountDialog } from "@/components/delete-account-dialog";
import { DevicesCard } from "@/components/devices-card";
import { MarketingEmailToggle } from "@/components/marketing-email-toggle";
import { MyTeamCard } from "@/components/my-team-card";
import { PlayerAvatar } from "@/components/my-games/player-avatar";
import { AccountAvatar, ProfileIdentity } from "@/components/profile-identity";
import { ReportProblemDialog } from "@/components/report-problem-dialog";
import { ThemePicker } from "@/components/theme-picker";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { DESKTOP_APP_URL } from "@/components/shell/sidebar";
import { Button } from "@/components/ui/button";
import { HairlineList, SectionLabel } from "@/components/ui/hairline-list";
import { PROFILE_ROW, ProfileDisclosure, ProfileRow, QUIET_LINK } from "@/components/profile-rows";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { createClient } from "@/lib/supabase/client";
import { signOutAndLeave } from "@/lib/sign-out";
import { getOrgContext, updateMyProfile, uploadAvatar, getSubscriptionStatus } from "@/lib/profile-db";
import { trackEvent } from "@/lib/analytics";
import { usePlayerAccess } from "@/lib/use-player-access";
import { useMyTeam } from "@/lib/my-team";
import { useMyLeaguePlayer } from "@/lib/use-my-league-player";
import { useCopy, useLang } from "@/lib/i18n";
import { PROFILE_COPY } from "@/lib/i18n/messages/profile";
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
  const { choices } = useMyTeam();

  const [ctx, setCtx] = useState<OrgContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sub, setSub] = useState<SubStatus | null>(null);
  const [importQuota, setImportQuota] = useState<ImportQuota | null>(null);
  const [loadingPortal, setLoadingPortal] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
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
  const leaguePlayer = useMyLeaguePlayer(user?.id);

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

  // Plan and usage as one line: "Free · 2 av 2 gratismatcher kvar".
  const planParts = activeOrgIsPersonal
    ? [
        isTrialing ? t.planTrial(planLabel) : planLabel,
        periodDate ? (isTrialing ? t.trialEnds(periodDate) : t.renews(periodDate)) : null,
      ].filter((x): x is string => !!x)
    : [t.planClub(planLabel, activeOrg?.orgName ?? "")];
  const usageSentence = playerMode && playerAccess
    ? t.freeGamesLeft(playerAccess.trialLeft, playerAccess.trialGames)
    : showUsage
      ? importQuota!.window === "lifetime"
        ? t.importsLifetime(importQuota!.remaining ?? 0, importQuota!.limit ?? 0)
        : t.importsMonthly(importQuota!.remaining ?? 0, importQuota!.limit ?? 0)
      : null;
  const usageAtLimit = usageAtCap || (playerMode && !!playerAccess && playerAccess.trialLeft <= 0);
  const boughtGames = playerMode && !!playerAccess && (!!pass || playerAccess.purchases.length > 0);
  // How the plan works, for whoever asks: behind "Hur fungerar det?", not under the row.
  const planHelp = playerMode
    ? t.gamesFooter
    : showUsage
      ? importQuota!.window === "lifetime"
        ? t.lifetimeNote
        : t.monthlyNote
      : !activeOrgIsPersonal
        ? t.clubPlanNote
        : null;

  const headerName = leaguePlayer?.player.name || fullName || user?.email?.split("@")[0] || "—";
  const leagueNumber = leaguePlayer?.player.number ?? null;
  // Coach or player in this space: the club role, or what they said at signup in the personal space.
  const teamRole = teamRoleIn(activeOrg ?? undefined, profile.declaredRole);
  const roleWord = profile.isPlatformAdmin
    ? t.role(null, true)
    : teamRole
      ? t.role(teamRole)
      : !activeOrgIsPersonal
        ? t.role(displayRole)
        : null;
  // "Tränare · Fryshuset Basketbollklubb": the league player keeps the league's own line.
  const headerMeta = leaguePlayer
    ? [myTeam?.name, myTeam?.leagueName, leagueNumber ? t.number(leagueNumber) : null]
    : [roleWord, myTeam?.name ?? (activeOrg && !activeOrg.isPersonal ? activeOrg.orgName : null)];
  // The team's crest is the picture; the account's own photo rides on it as a badge.
  const crestTeam = !leaguePlayer && myTeam?.logoUrl ? myTeam : null;

  return (
    <Page width="narrow">
      <Toolbar title={t.title} />
      <PageContent className="space-y-9">
        {/* ── Identity: the league's picture of the player, else the team's crest with the account's photo on it ── */}
        <ProfileIdentity
          name={headerName}
          meta={headerMeta}
          metaCrest={leaguePlayer ? myTeam : null}
          leaguePicture={
            leaguePlayer ? (
              <PlayerAvatar photoKey={leaguePlayer.photoKey} number={leagueNumber} name={leaguePlayer.player.name} size={84} />
            ) : null
          }
          crestTeam={crestTeam}
          avatarSrc={avatarPreview}
          initials={initials}
          onChangePhoto={() => fileInputRef.current?.click()}
          changePhotoLabel={t.changePhoto}
          editLabel={t.edit}
        />
        <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFileChange} />

        {/* ── Plan and usage: one sentence, the upgrade a quiet link beside it ── */}
        <section>
          <SectionLabel title={t.planHeader} />
          <HairlineList>
            <div className={cn(PROFILE_ROW, "flex-wrap gap-x-3 gap-y-1")}>
              <p className="min-w-0 flex-1 text-[15px] text-foreground">
                {planParts.join(" · ")}
                {usageSentence && (
                  <>
                    {" · "}
                    <span
                      className={cn(
                        "nums",
                        usageAtLimit ? "font-medium text-destructive" : usageWarn ? "font-medium text-warning" : undefined,
                      )}
                    >
                      {usageSentence}
                    </span>
                  </>
                )}
              </p>
              {activeOrgIsPersonal && (sub?.isActive || isFreeOrRookie) && (
                <button
                  type="button"
                  className={cn(QUIET_LINK, "shrink-0 text-[15px]")}
                  onClick={sub?.isActive ? () => void handleManageSubscription() : handleUpgrade}
                  disabled={loadingPortal}
                >
                  {loadingPortal ? t.opening : sub?.isActive ? t.manageSubscription : t.upgrade}
                </button>
              )}
            </div>
            {boughtGames && pass && (
              <ProfileRow label={t.seasonPass(seasonLabel(pass.seasonId))} description={`${pass.teamName} · ${pass.leagueName}`} />
            )}
            {boughtGames && playerAccess!.purchases.some((p) => p.kind === "single_game") && (
              <ProfileRow label={t.boughtGames} trailing={<span className="nums">{t.left(playerAccess!.singlesLeft)}</span>} />
            )}
            {boughtGames &&
              playerAccess!.purchases.map((p) => (
                <ProfileRow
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
                      <a href={p.receiptUrl} target="_blank" rel="noreferrer" className={QUIET_LINK}>
                        {t.receipt}
                      </a>
                    ) : undefined
                  }
                />
              ))}
          </HairlineList>
          {planHelp && <ProfileDisclosure label={t.planHelp}>{planHelp}</ProfileDisclosure>}
        </section>

        <MyTeamCard />

        {/* ── The active club, read-only for players ── */}
        {activeOrg && !activeOrg.isPersonal && (
          <section>
            <SectionLabel title={t.clubHeader} />
            <HairlineList>
              {canManageActiveOrg ? (
                <ProfileRow label={activeOrg.orgName} href="/organization" chevron />
              ) : (
                <ProfileRow
                  label={activeOrg.orgName}
                  value={[activeOrg.isNtOrg ? "NT" : null, ...activeOrgTeams.map((tm) => tm.name)].filter(Boolean).join(", ") || null}
                />
              )}
            </HairlineList>
          </section>
        )}

        {canMoveToClub && (
          <section>
            <SectionLabel title={t.personalSpaceHeader} />
            <HairlineList>
              <ProfileRow label={t.moveToClub} href="/profile/move-to-club" chevron />
            </HairlineList>
          </section>
        )}

        {/* ── About you ── */}
        <section>
          <SectionLabel title={t.personalHeader} />
          <HairlineList>
            <div className={PROFILE_ROW}>
              <Label htmlFor="full-name" className="w-20 shrink-0 text-[15px] font-normal text-muted-foreground">
                {t.fullName}
              </Label>
              <Input
                id="full-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={t.namePlaceholder}
                className="h-9"
              />
            </div>
            <ProfileRow
              leading={<AccountAvatar src={avatarPreview} initials={initials} className="size-9" textClassName="text-xs" />}
              label={t.photo}
              trailing={
                <Button variant="ghost" size="sm" onClick={() => fileInputRef.current?.click()}>
                  {t.changePhotoButton}
                </Button>
              }
            />
          </HairlineList>
          <div className="flex justify-end pt-3">
            <Button size="sm" onClick={handleSaveProfile} disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              {t.save}
            </Button>
          </div>
        </section>

        {/* ── Account ── */}
        <section>
          <SectionLabel title={t.accountHeader} />
          <HairlineList>
            <ProfileRow label={t.email} value={user?.email ?? ""} />
            <ProfileRow
              label={t.password}
              trailing={
                <Button variant="ghost" size="sm" onClick={handleChangePassword}>
                  {t.changePassword}
                </Button>
              }
            />
            {/* The toggle draws its own row; give it the list's edges. */}
            <div className="[&>label]:min-h-[52px] [&>label]:py-2.5 lg:[&>label]:px-1 [&>label>span>span:first-child]:text-[15px]">
              <MarketingEmailToggle />
            </div>
          </HairlineList>
        </section>

        {/* ── Language and appearance: the language is this browser's (a
               cookie); the theme follows the account to every app. ── */}
        <section>
          <SectionLabel title={t.displayHeader} />
          <HairlineList>
            <ProfileRow
              label={t.language}
              trailing={<SegmentedControl aria-label={t.language} value={lang} onValueChange={setLang} options={LANG_OPTIONS} />}
            />
            <div className={PROFILE_ROW}>
              <span className="min-w-0 flex-1 text-[15px] text-foreground">{t.appearance}</span>
              <SegmentedControl
                aria-label={t.appearance}
                value={(theme as "system" | "light" | "dark" | undefined) ?? "system"}
                onValueChange={(v) => setTheme(v)}
                options={[
                  { value: "system", label: t.system },
                  { value: "light", label: t.light },
                  { value: "dark", label: t.dark },
                ]}
              />
            </div>
            <div className="px-4 py-3 lg:px-1">
              <p className="mb-3 text-[15px] text-foreground">{t.theme}</p>
              <ThemePicker />
            </div>
          </HairlineList>
        </section>

        {/* DevicesCard still draws grouped boxes; on this page they lie flat between hairlines like the rest. */}
        <div className="[&_[data-slot=grouped-list]]:-mx-4 [&_[data-slot=grouped-list]]:rounded-none [&_[data-slot=grouped-list]]:border-y [&_[data-slot=grouped-list]]:border-separator [&_[data-slot=grouped-list]]:bg-transparent [&_[data-slot=grouped-list]]:ring-0 lg:[&_[data-slot=grouped-list]]:mx-0">
          <DevicesCard />
        </div>

        {/* ── Help: beside the sidebar these live in its account menu ── */}
        <section className="lg:hidden">
          <SectionLabel title={t.helpHeader} />
          <HairlineList>
            <ProfileRow leading={<MessageSquarePlus />} label={t.sendFeedback} onClick={() => setFeedbackOpen(true)} chevron />
            <a
              href={DESKTOP_APP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                PROFILE_ROW,
                "text-[15px] text-foreground outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection",
              )}
            >
              <Laptop className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1">{t.getDesktopApp}</span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground/60" />
            </a>
          </HairlineList>
        </section>
        <ReportProblemDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />

        <section>
          <HairlineList>
            {/* One string, not text plus an email node: see lib/sign-out.ts. */}
            <ProfileRow
              leading={<LogOut />}
              label={user?.email ? t.signOutOf(user.email) : t.signOut}
              onClick={() => void signOutAndLeave()}
            />
          </HairlineList>
        </section>

        <section>
          <HairlineList>
            <ProfileRow
              label={t.deleteRow}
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
          </HairlineList>
        </section>
      </PageContent>
    </Page>
  );
}
