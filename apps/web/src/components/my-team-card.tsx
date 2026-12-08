"use client";

import { useState } from "react";
import { GroupFooter } from "@/components/ui/group";
import { HairlineList, SectionLabel } from "@/components/ui/hairline-list";
import { PROFILE_ROW } from "@/components/profile-rows";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-context";
import { useMyTeam } from "@/lib/my-team";
import { TeamCrest } from "@/components/team-picker";
import { TeamDialog } from "@/components/team-dialog";
import {
  groupChoicesForProfile,
  spacesSharingAnswer,
  teamRoleIn,
  teamSpaces,
  type ProfileTeamRow,
} from "@scoutable/shared/lib/league-teams";
import { sortOrgsClubFirst } from "@scoutable/shared/lib/orgs";
import { useCopy } from "@/lib/i18n";
import { PROFILE_COPY } from "@/lib/i18n/messages/profile";
import { cn } from "@/lib/utils";

/**
 * Profile › Your team, rows on the page between hairlines. One row while every space uses the same team; one row
 * per answer once they differ. The team's crest, its full name (it wraps
 * rather than truncates: "Sollentuna Basket Herr" is the point of the row)
 * and its league; Change re-opens the picker with the spaces sharing that
 * answer pre-ticked.
 */
export function MyTeamCard() {
  const { myOrgs, profile } = useAuth();
  const { choices, loaded } = useMyTeam();
  const t = useCopy(PROFILE_COPY);
  const [editing, setEditing] = useState<ProfileTeamRow | null>(null);

  const spaces = sortOrgsClubFirst(teamSpaces(myOrgs));
  if (!loaded || spaces.length === 0) return null;
  const rows = groupChoicesForProfile(spaces, choices);
  const single = rows.length === 1;

  const editOrg = editing?.orgs[0] ?? null;
  const others = editOrg ? spaces.filter((o) => o.orgId !== editOrg.orgId) : [];

  return (
    <section>
      <SectionLabel title={t.teamHeader} />
      <HairlineList>
        {rows.map((row) => {
          const roleLine = t.roleLine(teamRoleIn(row.orgs[0], profile?.declaredRole));
          const used = t.usedIn(single, row.orgs.map((o) => (o.isPersonal ? t.personalSpace : o.orgName)));
          const meta = row.team
            ? [row.team.leagueName, roleLine, used]
            : row.unlistedTeam
              ? [t.unlisted, used]
              : [used];
          return (
            <div key={row.key} className={cn(PROFILE_ROW, "py-3")}>
              {row.team && <TeamCrest team={row.team} size={40} />}
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    "text-[15px] leading-snug [overflow-wrap:anywhere]",
                    row.team || row.unlistedTeam ? "font-semibold text-foreground" : "text-muted-foreground",
                  )}
                >
                  {row.team?.name ?? row.unlistedTeam ?? t.noTeam}
                </p>
                <p className="mt-0.5 text-callout text-muted-foreground">{meta.filter(Boolean).join(" · ")}</p>
              </div>
              <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setEditing(row)}>
                {row.team || row.unlistedTeam ? t.change : t.chooseTeam}
              </Button>
            </div>
          );
        })}
      </HairlineList>
      <GroupFooter className="px-0.5">{t.teamFooter}</GroupFooter>

      {editing && editOrg && (
        <TeamDialog
          key={editing.key}
          mode="change"
          org={editOrg}
          otherSpaces={others}
          defaultChecked={spacesSharingAnswer(spaces, choices, editOrg.orgId).filter((id) => id !== editOrg.orgId)}
          initialTeamId={editing.team?.id ?? null}
          role={teamRoleIn(editOrg, profile?.declaredRole)}
          onDone={() => setEditing(null)}
          onDismiss={() => setEditing(null)}
        />
      )}
    </section>
  );
}
