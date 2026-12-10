"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { GroupHeader, GroupedList } from "@/components/ui/group";
import { SpaceAvatar } from "@/components/space-avatar";
import { ClubLogoPicker, saveLogoChoice } from "@/components/admin/club-logo-picker";
import { useTeamCatalog } from "@/lib/my-team";
import { createClient } from "@/lib/supabase/client";
import { clubCrestCandidates, type CrestCandidate, type PickedTeam } from "@scoutable/shared/lib/club-crest";
import { getOrgCrestPicks } from "@scoutable/shared/lib/org-logo";
import type { OrgWithCount } from "@scoutable/shared/types/org";

interface Suggestion {
  org: OrgWithCount;
  picked: PickedTeam[];
  best: CrestCandidate;
  /** How many crests fit. */
  count: number;
  /** The crest to use with one click; null when the hints disagree. */
  confident: string | null;
}

/**
 * Clubs without a logo, each with the crest that fits it best: the league
 * team its members picked as "Your team", else a league club with its name.
 * Nothing is saved until the admin clicks; "Use all" takes only the
 * suggestions with one clear crest. Gone once every club has a logo.
 */
export function SuggestedLogos({ orgs, onSaved }: { orgs: OrgWithCount[]; onSaved: () => Promise<void> | void }) {
  const { teams: catalog } = useTeamCatalog();
  const [picks, setPicks] = useState<Map<string, PickedTeam[]> | null>(null);
  const [saving, setSaving] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    getOrgCrestPicks(createClient())
      .then((rows) => {
        if (cancelled) return;
        const byOrg = new Map<string, PickedTeam[]>();
        for (const r of rows) byOrg.set(r.orgId, [...(byOrg.get(r.orgId) ?? []), r]);
        setPicks(byOrg);
      })
      .catch((e) => {
        console.error("[admin] logo suggestions:", e);
        if (!cancelled) setPicks(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [orgs]);

  const suggestions = useMemo<Suggestion[]>(() => {
    if (!catalog || !picks) return [];
    return orgs
      .filter((o) => !o.isPersonal && !o.logoUrl)
      .flatMap((org) => {
        const picked = picks.get(org.id) ?? [];
        const { candidates, confident } = clubCrestCandidates(org.name, { picked, catalog });
        const best = candidates.find((c) => c.url === confident) ?? candidates[0];
        return best ? [{ org, picked, best, count: candidates.length, confident }] : [];
      });
  }, [orgs, picks, catalog]);

  if (suggestions.length === 0) return null;
  const sure = suggestions.filter((s) => s.confident);

  async function use(items: Suggestion[]) {
    setSaving(new Set(items.map((s) => s.org.id)));
    const results = await Promise.allSettled(items.map((s) => saveLogoChoice(s.org.id, { kind: "url", url: s.confident! })));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) toast.error(`${failed} of ${items.length} logos weren't saved.`);
    else toast.success(items.length === 1 ? `${items[0].org.name} has its logo` : `${items.length} clubs have their logos`);
    setSaving(new Set());
    await onSaved();
  }

  return (
    <section>
      <GroupHeader
        title={
          <>
            Suggested logos <span className="font-normal text-muted-foreground nums">{suggestions.length}</span>
          </>
        }
        action={
          sure.length > 1 ? (
            <Button size="sm" onClick={() => void use(sure)} disabled={saving.size > 0}>
              Use all {sure.length}
            </Button>
          ) : undefined
        }
      />
      <GroupedList>
        {suggestions.map((s) => (
          <div key={s.org.id} className="flex min-h-14 items-center gap-3 px-4 py-2">
            <SpaceAvatar name={s.org.name} personal={false} className="size-9 rounded-lg text-xs max-sm:hidden" />
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground max-sm:hidden" aria-hidden />
            <SpaceAvatar name={s.best.label} personal={false} logoUrl={s.best.url} className="size-9 rounded-lg" />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm text-foreground">{s.org.name}</span>
              <span className="truncate text-callout text-muted-foreground">
                {s.count > 1 ? `${s.count} crests fit` : sourceLine(s.best)}
              </span>
            </div>
            {saving.has(s.org.id) ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            ) : s.confident ? (
              <Button size="sm" variant="secondary" onClick={() => void use([s])}>
                Use
              </Button>
            ) : (
              <ClubLogoPicker
                name={s.org.name}
                value={null}
                picked={s.picked}
                bare
                onChange={(choice) => {
                  if (!choice) return;
                  setSaving(new Set([s.org.id]));
                  saveLogoChoice(s.org.id, choice)
                    .then(() => toast.success(`${s.org.name} has its logo`))
                    .catch((e) => toast.error((e as Error).message))
                    .finally(() => {
                      setSaving(new Set());
                      void onSaved();
                    });
                }}
              />
            )}
          </div>
        ))}
      </GroupedList>
    </section>
  );
}

/** "Sollentuna Basketklubb · 3 members picked it", or "Sollentuna Basketklubb · name match". */
function sourceLine(c: CrestCandidate): string {
  if (c.source === "members") return `${c.label} · ${c.picks === 1 ? "1 member picked it" : `${c.picks} members picked it`}`;
  return `${c.label} · name match`;
}
