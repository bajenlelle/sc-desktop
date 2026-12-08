"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AutoHeight } from "@/components/ui/auto-height";
import { Callout, GroupedList } from "@/components/ui/group";
import { Switch } from "@/components/ui/switch";
import { fadeVariants } from "@/lib/motion";
import { TeamPicker } from "@/components/team-picker";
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

export function TeamDialog({ mode, org, otherSpaces, defaultChecked, initialTeamId, role, onDone, onDismiss }: TeamDialogProps) {
  const a = useTeamAnswer({ mode, org, otherSpaces, defaultChecked, initialTeamId, onDone, onDismiss });
  const t = a.t;
  const roleKey = role ?? "none";

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !a.saving) onDismiss(); }}>
      <DialogContent className="max-w-lg" showCloseButton={mode === "change"}>
        <DialogHeader>
          <DialogTitle>{t.teamTitle[roleKey]}</DialogTitle>
          <DialogDescription>
            {org.isPersonal ? "" : `${t.forSpace(org.orgName)} `}
            {mode === "step" ? t.teamSubtitleStep[roleKey] : t.teamSubtitleChange}
          </DialogDescription>
        </DialogHeader>

        {/* The body changes shape (list, note, loading, error): the height
            springs and the contents cross-fade. */}
        <AutoHeight>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={a.noteMode ? "note" : a.failed ? "failed" : a.teams === null ? "loading" : "list"}
              variants={fadeVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              {a.noteMode ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="unlisted-team">{t.unlistedLabel}</Label>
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
                  teams={a.teams}
                  suggestedIds={a.suggestedIds}
                  selectedId={a.selectedId}
                  onSelect={(team) => a.setSelectedId(team.id)}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </AutoHeight>

        {otherSpaces.length > 0 && (
          <GroupedList>
            {otherSpaces.map((o) => (
              <label key={o.orgId} className="flex min-h-10 cursor-default items-center gap-3 px-4 py-2 text-sm">
                <span className="flex-1">{t.alsoUse(o.isPersonal ? t.personalSpace : o.orgName)}</span>
                <Switch checked={a.checked.has(o.orgId)} onCheckedChange={(v) => a.toggleSpace(o.orgId, v)} />
              </label>
            ))}
          </GroupedList>
        )}

        {/* Three buttons don't fit a phone in one row: the link takes its own
            line there and the actions sit right beneath it. */}
        <DialogFooter className="flex-wrap items-center gap-y-2 sm:justify-between">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 text-muted-foreground max-sm:basis-full max-sm:justify-start"
            onClick={() => a.setNoteMode(!a.noteMode)}
          >
            {a.noteMode ? t.backToList : t.notListed}
          </Button>
          <div className="flex gap-2 max-sm:ml-auto">
            {mode === "step" ? (
              <Button variant="ghost" onClick={() => void a.skip()} disabled={a.saving}>
                {t.skip}
              </Button>
            ) : (
              <Button variant="ghost" onClick={onDismiss} disabled={a.saving}>
                {t.cancel}
              </Button>
            )}
            <Button onClick={() => void a.saveAnswer()} disabled={!a.canSave || a.saving}>
              {a.saving && <Loader2 className="animate-spin" />}
              {a.noteMode ? t.send : mode === "step" ? t.continue : t.save}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
