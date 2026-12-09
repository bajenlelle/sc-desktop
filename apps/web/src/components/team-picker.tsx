"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { SearchField } from "@/components/ui/search-field";
import { pressable } from "@/lib/pressable";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useCopy } from "@/lib/i18n";
import { ONBOARDING_COPY } from "@/lib/i18n/messages/onboarding";
import { LEAGUE_DISPLAY_ORDER, groupTeams, searchTeams } from "@scoutable/shared/lib/league-teams";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

/**
 * A team's crest. Round on purpose: spaces use square icons, so a team never
 * looks like a space.
 */
export function TeamCrest({ team, size = 28 }: { team: Pick<LeagueTeam, "name" | "logoUrl">; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size };
  if (team.logoUrl && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- remote league crests, sized by CSS
      <img
        src={team.logoUrl}
        alt=""
        style={style}
        className="shrink-0 rounded-full bg-white object-contain p-[2px] ring-1 ring-separator"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span
      style={{ ...style, fontSize: Math.max(10, Math.round(size * 0.36)) }}
      className="flex shrink-0 items-center justify-center rounded-full bg-fill-2 font-semibold text-muted-foreground ring-1 ring-separator"
    >
      {initials(team.name)}
    </span>
  );
}

/** Team name with its league, the pair that tells "Sollentuna Basket" the team from a space. */
export function TeamLabel({ team, className }: { team: LeagueTeam; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <span className="truncate font-medium text-foreground">{team.name}</span>
      <Badge variant="outline" className="font-normal text-muted-foreground">
        {team.leagueName}
      </Badge>
    </span>
  );
}

function leagueRank(leagueId: string): number {
  const i = (LEAGUE_DISPLAY_ORDER as readonly string[]).indexOf(leagueId);
  return i === -1 ? LEAGUE_DISPLAY_ORDER.length : i;
}

interface TeamPickerProps {
  teams: LeagueTeam[];
  suggestedIds: ReadonlySet<string>;
  selectedId: string | null;
  onSelect: (team: LeagueTeam) => void;
  /**
   * page: the first-run step, the list runs with the page. dialog: the list
   * fills the sheet and scrolls under the search and the league chips, which
   * stay put at its top.
   */
  variant?: "page" | "dialog";
  /** Shown after the last team, inside the list (dialog: what follows the list scrolls with it). */
  listFooter?: React.ReactNode;
}

/** A mouse or trackpad: focus the search at once. On a phone the keyboard would cover the list. */
function finePointer(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;
}

/**
 * Finding your team: a large search field, the leagues as chips to narrow
 * the list, and rows led by the crest. The chosen row is outlined in ink with
 * a check (selection isn't an accent). The club's own teams come first when
 * the space has suggestions.
 */
export function TeamPicker({ teams, suggestedIds, selectedId, onSelect, variant = "dialog", listFooter }: TeamPickerProps) {
  const t = useCopy(ONBOARDING_COPY);
  const dialog = variant === "dialog";
  const [query, setQuery] = useState("");
  const [autoFocus] = useState(() => dialog && finePointer());
  // The list has scrolled under the search: a hairline marks the edge.
  const [scrolled, setScrolled] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  // Changing a team: open the sheet with the current one in view.
  useEffect(() => {
    if (!dialog) return;
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" });
    // Only on opening: later choices are made where the player is looking.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [league, setLeague] = useState<string | null>(null);

  const leagues = useMemo(() => {
    const byId = new Map<string, string>();
    for (const team of teams) byId.set(team.leagueId, team.leagueName);
    return [...byId.entries()]
      .sort((a, b) => leagueRank(a[0]) - leagueRank(b[0]) || a[1].localeCompare(b[1], "sv"))
      .map(([id, name]) => ({ id, name }));
  }, [teams]);

  const sections = useMemo(() => {
    const inLeague = league ? teams.filter((x) => x.leagueId === league) : teams;
    return groupTeams(searchTeams(inLeague, query), suggestedIds);
  }, [teams, query, league, suggestedIds]);

  const chip = (on: boolean) =>
    cn(
      "h-8 shrink-0 rounded-full px-3.5 text-[14px] font-medium outline-none transition-[background-color,color,transform] duration-100 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-selection",
      on ? "bg-foreground text-background" : "bg-fill-1 text-foreground hover:bg-fill-2",
    );

  return (
    <div className={cn(dialog ? "flex min-h-0 flex-1 flex-col" : "grid grid-cols-[minmax(0,1fr)] gap-3")}>
      {/* Grid tracks here are minmax(0, 1fr): an auto track grows to its content,
          and the search input's intrinsic width pushed it off a 375 px phone. */}
      <div
        className={cn(
          "grid grid-cols-[minmax(0,1fr)] gap-3",
          dialog && "relative -mx-5 px-5 pb-3 transition-[box-shadow] duration-150 sm:-mx-6 sm:px-6",
          dialog && scrolled && "shadow-[0_0.5px_0_var(--separator)]",
        )}
      >
      <SearchField
        autoFocus={autoFocus}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t.searchPlaceholder}
        spellCheck={false}
        autoCorrect="off"
        autoComplete="off"
        aria-label={t.searchPlaceholder}
        // A neutral ring: focus is not a choice, and cyan stays for links.
        inputClassName="h-11 rounded-[12px] pl-9 text-[16px] focus:ring-foreground/20 pointer-coarse:h-11 pointer-coarse:rounded-[12px] pointer-coarse:pl-9"
      />
      {leagues.length > 1 && (
        <div
          className={cn(
            "-mx-5 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            dialog ? "sm:-mx-6 sm:px-6" : "pb-1",
          )}
          role="tablist"
        >
          <button type="button" role="tab" aria-selected={league === null} className={chip(league === null)} onClick={() => setLeague(null)}>
            {t.allLeagues}
          </button>
          {leagues.map((l) => (
            <button key={l.id} type="button" role="tab" aria-selected={league === l.id} className={chip(league === l.id)} onClick={() => setLeague(l.id)}>
              {l.name}
            </button>
          ))}
        </div>
      )}
      </div>
      <div
        className={cn(dialog ? "-mx-5 min-h-0 flex-1 overflow-y-auto overscroll-contain sm:-mx-6 sm:px-1" : "-mx-5")}
        ref={listRef}
        onScroll={dialog ? (e) => setScrolled(e.currentTarget.scrollTop > 0) : undefined}
      >
      <div role="listbox" aria-label={t.searchPlaceholder}>
        {sections.length === 0 && <p className="px-5 py-10 text-center text-callout text-muted-foreground">{t.noMatch(query.trim())}</p>}
        {sections.map((section) => (
          <div key={section.kind === "club" ? "club" : section.leagueId}>
            {(section.kind === "club" || league === null) && (
              <div
                className={cn(
                  "sticky top-0 z-10 px-5 pt-4 pb-1.5 text-subheadline font-semibold text-muted-foreground backdrop-blur-xl",
                  dialog ? "bg-material-sheet/85" : "bg-background/85",
                )}
              >
                {section.kind === "club" ? t.yourClub : section.leagueName}
              </div>
            )}
            {section.teams.map((team) => {
              const selected = team.id === selectedId;
              return (
                <div
                  key={team.id}
                  {...pressable(() => onSelect(team))}
                  role="option"
                  aria-selected={selected}
                  className={cn(
                    "relative flex min-h-[60px] w-full cursor-default items-center gap-3.5 px-5 py-2 text-left outline-none transition-[background-color,box-shadow] duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection",
                    // The chosen team is outlined in ink, as Airbnb marks a choice; no tint.
                    selected && "z-[1] rounded-[12px] shadow-[inset_0_0_0_2px_var(--foreground)] hover:bg-transparent",
                  )}
                >
                  <TeamCrest team={team} size={38} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-foreground">{team.name}</span>
                    <span className="block truncate text-callout text-muted-foreground">
                      {/* The league is in the section's header (or the chip); here only the club, when it differs. */}
                      {section.kind === "club" ? team.leagueName : team.clubName && team.clubName !== team.name ? team.clubName : null}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full transition-[opacity,transform] duration-150",
                      selected ? "scale-100 bg-foreground text-background opacity-100" : "scale-75 opacity-0",
                    )}
                  >
                    <Check className="size-3.5 stroke-[3]" />
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {listFooter && <div className={cn("px-5", dialog && "pb-2")}>{listFooter}</div>}
      </div>
    </div>
  );
}
