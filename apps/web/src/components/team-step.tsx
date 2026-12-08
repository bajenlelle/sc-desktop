"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { ChoiceTiles } from "@/components/auth/auth-frame";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/group";
import { Input } from "@/components/ui/input";
import { FocusedStep, StepTextAction } from "@/components/ui/focused-step";
import { Switch } from "@/components/ui/switch";
import { TeamCrest, TeamPicker } from "@/components/team-picker";
import { useTeamAnswer } from "@/components/onboarding/use-team-answer";
import { useMyTeam } from "@/lib/my-team";
import { setDeclaredRole } from "@/lib/profile-db";
import { trackEvent } from "@/lib/analytics";
import { useCopy } from "@/lib/i18n";
import { ONBOARDING_COPY } from "@/lib/i18n/messages/onboarding";
import { needsTeamStep, spacesWithoutChoice, teamRoleIn, teamSpaces } from "@scoutable/shared/lib/league-teams";
import type { TeamRole } from "@scoutable/shared/types/league-team";
import type { OrgMembership } from "@scoutable/shared/types/org";

/** sessionStorage: how many steps this first run has, read by the claim step on /my-games. */
export const FIRST_RUN_STEPS = "sc_first_run_steps";

/** "Spelar du eller tränar du?": only for accounts that skipped the signup form's choice (Apple, Google). */
function RoleStep({ step, steps, onChosen }: { step: number; steps: number; onChosen: (role: TeamRole) => void }) {
  const t = useCopy(ONBOARDING_COPY);
  const [role, setRole] = useState<TeamRole | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!role) return;
    setSaving(true);
    trackEvent("declared_role_selected", { role });
    try {
      await setDeclaredRole(role);
    } catch (e) {
      console.error("[first-run] role save failed:", e);
    }
    onChosen(role);
  }

  return (
    <FocusedStep
      overlay
      step={step}
      steps={steps}
      title={t.roleTitle}
      subtitle={t.roleSubtitle}
      action={
        <Button size="xl" disabled={!role || saving} onClick={save}>
          {saving && <Loader2 className="animate-spin" />}
          {t.continue}
        </Button>
      }
    >
      <ChoiceTiles
        label={t.roleLabel}
        value={role}
        onChange={setRole}
        options={[
          { value: "player", title: t.rolePlayer, hint: t.rolePlayerHint },
          { value: "coach", title: t.roleCoach, hint: t.roleCoachHint },
        ]}
      />
    </FocusedStep>
  );
}

/** "Vilket lag spelar du i?": the whole screen, the picker on the page, the chosen team above Continue. */
function TeamScreen({
  org,
  role,
  step,
  steps,
  onBack,
  onDone,
  onDismiss,
}: {
  org: OrgMembership;
  role: TeamRole | null;
  step: number;
  steps: number;
  onBack?: () => void;
  onDone: () => void;
  onDismiss: () => void;
}) {
  const { myOrgs } = useAuth();
  const { choices } = useMyTeam();
  const others = spacesWithoutChoice(teamSpaces(myOrgs), choices, org.orgId);
  // Joined a club after answering elsewhere: start from the team they already picked.
  const initialTeamId = choices.find((c) => c.team)?.team?.id ?? null;
  const a = useTeamAnswer({
    mode: "step",
    org,
    otherSpaces: others,
    defaultChecked: others.map((o) => o.orgId),
    initialTeamId,
    onDone,
    onDismiss,
  });
  const t = a.t;
  const roleKey = role ?? "none";

  const action = (
    <div className="flex w-full flex-col gap-3">
      {!a.noteMode && a.selected && (
        <div className="flex items-center gap-3 rounded-[14px] bg-fill-1 px-3.5 py-3">
          <TeamCrest team={a.selected} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block text-caption font-semibold tracking-wide text-muted-foreground uppercase">{t.chosen}</span>
            <span className="block truncate text-[16px] font-semibold text-foreground">{a.selected.name}</span>
            <span className="block truncate text-callout text-muted-foreground">{a.selected.leagueName}</span>
          </span>
        </div>
      )}
      <Button size="xl" disabled={!a.canSave || a.saving} onClick={() => void a.saveAnswer()}>
        {a.saving && <Loader2 className="animate-spin" />}
        {a.noteMode ? t.send : t.continue}
      </Button>
    </div>
  );

  return (
    <FocusedStep
      overlay
      step={step}
      steps={steps}
      onBack={a.noteMode ? () => a.setNoteMode(false) : onBack}
      backLabel={t.back}
      title={t.teamTitle[roleKey]}
      subtitle={org.isPersonal ? t.teamSubtitleStep[roleKey] : `${t.forSpace(org.orgName)} ${t.teamSubtitleStep[roleKey]}`}
      action={action}
      secondary={
        <div className="flex flex-wrap items-center justify-center">
          <StepTextAction onClick={() => a.setNoteMode(!a.noteMode)}>{a.noteMode ? t.backToList : t.notListed}</StepTextAction>
          {!a.noteMode && <StepTextAction onClick={() => void a.skip()}>{t.skip}</StepTextAction>}
        </div>
      }
    >
      {a.noteMode ? (
        <div className="grid gap-2">
          <label htmlFor="unlisted-team" className="text-subheadline font-semibold text-muted-foreground">
            {t.unlistedLabel}
          </label>
          <Input
            id="unlisted-team"
            autoFocus
            maxLength={120}
            value={a.note}
            onChange={(e) => a.setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void a.saveAnswer();
            }}
            placeholder={t.unlistedPlaceholder}
            className="h-12 rounded-[12px] text-[16px]"
          />
          <p className="text-callout text-muted-foreground">{t.unlistedHelp}</p>
        </div>
      ) : a.failed ? (
        <Callout
          tone="neutral"
          action={
            <Button size="xs" variant="ghost" onClick={a.retry}>
              {t.tryAgain}
            </Button>
          }
        >
          {t.loadFailed}
        </Callout>
      ) : a.teams === null ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <TeamPicker
          variant="page"
          teams={a.teams}
          suggestedIds={a.suggestedIds}
          selectedId={a.selectedId}
          onSelect={(team) => a.setSelectedId(team.id)}
        />
      )}
      {!a.noteMode && others.length > 0 && (
        <div className="mt-6 divide-y divide-separator border-y border-separator">
          {others.map((o) => (
            <label key={o.orgId} className="flex min-h-12 cursor-default items-center gap-3 py-2 text-[15px]">
              <span className="flex-1">{t.alsoUse(o.isPersonal ? t.personalSpace : o.orgName)}</span>
              <Switch checked={a.checked.has(o.orgId)} onCheckedChange={(v) => a.toggleSpace(o.orgId, v)} />
            </label>
          ))}
        </div>
      )}
    </FocusedStep>
  );
}

/**
 * The first run, as focused steps over the app instead of a dialog over a
 * page: (the role, for Apple and Google signups) → the team → for a player in
 * their personal space, "Vem är du?" on /my-games (its step counts here).
 * Shown once per space while that space has no answer; skipping and "isn't
 * listed" are answers too, closing only hides it until the next launch.
 */
export function TeamStep() {
  const { activeOrg, profile, deviceBlocked, reloadProfile } = useAuth();
  const { choices, loaded } = useMyTeam();
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [roleOverride, setRoleOverride] = useState<TeamRole | null>(null);
  const [atRole, setAtRole] = useState<boolean | null>(null);
  const shownRef = useRef<Set<string>>(new Set());

  const org = activeOrg && !activeOrg.isNtOrg ? activeOrg : null;
  const declared = roleOverride ?? profile?.declaredRole ?? null;
  const role = teamRoleIn(org ?? undefined, declared);
  const open = org !== null && !deviceBlocked && loaded && needsTeamStep(choices, org.orgId) && !hidden.has(org.orgId);
  // The role question comes first only in the personal space and only when nobody has answered it.
  const needsRole = !!org?.isPersonal && !!profile && profile.declaredRole == null && roleOverride === null;
  const showRole = open && (atRole ?? needsRole);
  const steps = (needsRole || atRole !== null ? 1 : 0) + 1 + (org?.isPersonal && role === "player" ? 1 : 0);
  const teamStepNumber = needsRole || atRole !== null ? 2 : 1;

  // "Vem är du?" on /my-games is the run's last step: tell it how many steps there were.
  useEffect(() => {
    if (!open) return;
    try {
      sessionStorage.setItem(FIRST_RUN_STEPS, String(steps));
    } catch {
      // Without storage the claim screen counts two steps.
    }
  }, [open, steps]);

  useEffect(() => {
    if (!open || !org || shownRef.current.has(org.orgId)) return;
    shownRef.current.add(org.orgId);
    trackEvent("team_step_shown", { role });
  }, [open, org, role]);

  // While a step covers the app, the page under it doesn't scroll.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!org) return null;
  const hide = () => setHidden((prev) => new Set(prev).add(org.orgId));

  return (
    <AnimatePresence mode="wait">
      {open &&
        (showRole ? (
          <RoleStep
            key="role"
            step={1}
            steps={Math.max(steps, 2)}
            onChosen={(r) => {
              setRoleOverride(r);
              setAtRole(false);
              void reloadProfile();
            }}
          />
        ) : (
          <TeamScreen
            key={`team-${org.orgId}`}
            org={org}
            role={role}
            step={teamStepNumber}
            steps={steps}
            onBack={atRole === false ? () => setAtRole(true) : undefined}
            onDone={() => {}}
            onDismiss={hide}
          />
        ))}
    </AnimatePresence>
  );
}
