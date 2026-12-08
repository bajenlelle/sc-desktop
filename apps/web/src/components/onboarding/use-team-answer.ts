"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useMyTeam, useSpaceSuggestions, useTeamCatalog } from "@/lib/my-team";
import { trackEvent } from "@/lib/analytics";
import { useCopy } from "@/lib/i18n";
import { ONBOARDING_COPY } from "@/lib/i18n/messages/onboarding";
import type { OrgMembership } from "@scoutable/shared/types/org";

/**
 * The answer to "which team?" for a space, shared by the first-run step and
 * Profile's Change team dialog: the catalogue, the chosen team or the
 * "isn't listed" note, the other spaces to apply it to, and saving or
 * skipping with their analytics.
 */
export function useTeamAnswer({
  mode,
  org,
  otherSpaces,
  defaultChecked,
  initialTeamId,
  onDone,
  onDismiss,
}: {
  mode: "step" | "change";
  org: OrgMembership;
  otherSpaces: OrgMembership[];
  defaultChecked: string[];
  initialTeamId: string | null;
  onDone: () => void;
  onDismiss: () => void;
}) {
  const t = useCopy(ONBOARDING_COPY);
  const { save } = useMyTeam();
  const { teams, failed, retry } = useTeamCatalog();
  const suggestedIds = useSpaceSuggestions(org.orgId, org.isPersonal);
  const [selectedId, setSelectedId] = useState<string | null>(initialTeamId);
  const [checked, setChecked] = useState<Set<string>>(() => new Set(defaultChecked));
  const [noteMode, setNoteMode] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const surface = mode === "step" ? "step" : "profile";

  const orgIds = () => [org.orgId, ...otherSpaces.filter((o) => checked.has(o.orgId)).map((o) => o.orgId)];
  const canSave = noteMode ? note.trim().length > 0 : selectedId !== null;
  const selected = teams?.find((x) => x.id === selectedId) ?? null;

  async function saveAnswer() {
    if (!canSave || saving) return;
    const ids = orgIds();
    setSaving(true);
    try {
      if (noteMode) {
        await save(ids, { unlistedTeam: note.trim() });
        trackEvent("team_unlisted", { surface, spaces: ids.length });
        toast.success(t.unlistedThanks);
      } else {
        await save(ids, { teamId: selectedId });
        trackEvent("team_selected", {
          surface,
          league_id: selected?.leagueId ?? null,
          team_name: selected?.name ?? null,
          suggested: selectedId !== null && suggestedIds.has(selectedId),
          spaces: ids.length,
          includes_personal: [org, ...otherSpaces].some((o) => o.isPersonal && ids.includes(o.orgId)),
        });
        if (mode === "change") toast.success(t.saved);
      }
      onDone();
    } catch (e) {
      console.error("[team] save failed:", e);
      toast.error(t.saveFailed);
    } finally {
      setSaving(false);
    }
  }

  async function skip() {
    setSaving(true);
    try {
      await save([org.orgId], {});
      trackEvent("team_step_skipped");
      onDone();
    } catch (e) {
      console.error("[team] skip failed:", e);
      onDismiss(); // don't trap them in the step; it comes back next launch
    } finally {
      setSaving(false);
    }
  }

  function toggleSpace(orgId: string, on: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(orgId);
      else next.delete(orgId);
      return next;
    });
  }

  return {
    t,
    teams,
    failed,
    retry,
    suggestedIds,
    selectedId,
    setSelectedId,
    selected,
    checked,
    toggleSpace,
    noteMode,
    setNoteMode,
    note,
    setNote,
    saving,
    canSave,
    saveAnswer,
    skip,
  };
}
