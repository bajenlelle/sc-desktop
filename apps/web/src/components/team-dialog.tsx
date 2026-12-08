"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Callout } from "@/components/ui/group";
import { StepTextAction } from "@/components/ui/focused-step";
import { Switch } from "@/components/ui/switch";
import { fadeVariants } from "@/lib/motion";
import { TeamCrest, TeamPicker } from "@/components/team-picker";
import { useTeamAnswer } from "@/components/onboarding/use-team-answer";
import type { TeamRole } from "@scoutable/shared/types/league-team";
import type { OrgMembership } from "@scoutable/shared/types/org";

interface TeamDialogProps {
  /** step: the once-per-space onboarding question. change: from Profile. */
  mode: "step" | "change";
  /** The space being answered for. */
  org: OrgMembership;
  /** Spaces offered as "Also use this team in …". */
  otherSpaces: OrgMembership[];
  defaultChecked: string[];
  initialTeamId: string | null;
  role: TeamRole | null;
  /** Answered: saved a team, a note, or skipped. */
  onDone: () => void;
  /** Closed without answering. */
  onDismiss: () => void;
}

/**
 * Changing your team, built like the first-run team screen: the question as
 * the title, the list straight on the sheet (it scrolls under the search and
 * the league chips), and a bar at the bottom with the chosen team beside
 * Save. Closing the sheet is cancelling.
 */
export function TeamDialog({ mode, org, otherSpaces, defaultChecked, initialTeamId, role, onDone, onDismiss }: TeamDialogProps) {
  const a = useTeamAnswer({ mode, org, otherSpaces, defaultChecked, initialTeamId, onDone, onDismiss });
  const t = a.t;
  const roleKey = role ?? "none";

  const spaces = otherSpaces.length > 0 && (
    <div className="divide-y divide-separator border-y border-separator">
      {otherSpaces.map((o) => (
        <label key={o.orgId} className="flex min-h-12 cursor-default items-center gap-3 py-2 text-[15px]">
          <span className="flex-1">{t.alsoUse(o.isPersonal ? t.personalSpace : o.orgName)}</span>
          <Switch checked={a.checked.has(o.orgId)} onCheckedChange={(v) => a.toggleSpace(o.orgId, v)} />
        </label>
      ))}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !a.saving) onDismiss(); }}>
      <DialogContent
        showCloseButton={mode === "change"}
        // On a phone, opening on the list: focusing the search would raise the keyboard over it.
        onOpenAutoFocus={(e) => {
          if (window.matchMedia("(pointer: coarse)").matches) e.preventDefault();
        }}
        className="flex max-w-lg flex-col gap-0 overflow-hidden max-sm:h-[calc(100dvh-var(--safe-top)-2.5rem)] sm:h-[min(46rem,calc(100vh-2rem))]"
      >
        <DialogHeader className="shrink-0 pt-1 pr-10 pb-4">
          <DialogTitle className="type-title text-[26px]">{t.teamTitle[roleKey]}</DialogTitle>
          {/* The space and the why are for screen readers; the sheet shows the list. */}
          <DialogDescription className="sr-only">
            {org.isPersonal ? "" : `${t.forSpace(org.orgName)} `}
            {mode === "step" ? t.teamSubtitleStep[roleKey] : t.teamSubtitleChange}
          </DialogDescription>
        </DialogHeader>

        {/* The body changes shape (list, note, loading, error): the contents cross-fade. */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={a.noteMode ? "note" : a.failed ? "failed" : a.teams === null ? "loading" : "list"}
              variants={fadeVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="flex min-h-0 flex-1 flex-col"
            >
              {a.noteMode ? (
                <div className="-mx-1 grid content-start gap-6 overflow-y-auto px-1 pb-4">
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
                      className="h-12 rounded-[12px] text-[16px] focus-visible:ring-foreground/20 pointer-coarse:h-12 pointer-coarse:rounded-[12px]"
                    />
                    <p className="text-callout text-muted-foreground">{t.unlistedHelp}</p>
                  </div>
                  {spaces}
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
                <div className="flex flex-1 items-center justify-center">
                  <Loader2 className="size-5 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <TeamPicker
                  teams={a.teams}
                  suggestedIds={a.suggestedIds}
                  selectedId={a.selectedId}
                  onSelect={(team) => a.setSelectedId(team.id)}
                  listFooter={
                    <div className="grid gap-4 pt-4">
                      {spaces}
                      <div className="flex justify-center">
                        <StepTextAction onClick={() => a.setNoteMode(true)}>{t.notListed}</StepTextAction>
                      </div>
                    </div>
                  }
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* The chosen team beside Save, as the first run shows it above Continue. */}
        <div className="-mx-5 flex min-h-[66px] shrink-0 items-center gap-3 border-t border-separator px-5 pt-3 sm:-mx-6 sm:px-6 sm:pt-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {a.noteMode ? (
              <button
                type="button"
                onClick={() => a.setNoteMode(false)}
                className="-ml-1 h-11 truncate rounded-full px-1 text-[15px] font-medium text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection"
              >
                {t.backToList}
              </button>
            ) : a.selected ? (
              <>
                <TeamCrest team={a.selected} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-foreground">{a.selected.name}</span>
                  <span className="block truncate text-callout text-muted-foreground">{a.selected.leagueName}</span>
                </span>
              </>
            ) : mode === "step" ? (
              <button
                type="button"
                onClick={() => void a.skip()}
                disabled={a.saving}
                className="-ml-1 h-11 truncate rounded-full px-1 text-[15px] font-medium text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection"
              >
                {t.skip}
              </button>
            ) : null}
          </div>
          <Button
            size="xl"
            className="w-auto shrink-0 px-7 sm:h-11"
            onClick={() => void a.saveAnswer()}
            disabled={!a.canSave || a.saving}
          >
            {a.saving && <Loader2 className="animate-spin" />}
            {a.noteMode ? t.send : mode === "step" ? t.continue : t.save}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
