"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout, GroupFooter, GroupHeader } from "@/components/ui/group";
import { SearchField } from "@/components/ui/search-field";
import { PlayerAvatar } from "@/components/my-games/player-avatar";
import { PlayerCard } from "@/components/my-games/player-card";
import { useTeamColour } from "@/components/my-games/use-team-colour";
import { playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { useAuth } from "@/components/auth-context";
import { useMyTeam } from "@/lib/my-team";
import { pressable } from "@/lib/pressable";
import { trackEvent } from "@/lib/analytics";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import type { PlayerCopy } from "@/lib/player-copy";
import { listLeagueTeamRoster } from "@scoutable/shared/lib/highlight-pitch-db";
import { listCatalogPlayers, type CatalogPlayer } from "@scoutable/shared/lib/league-players-db";
import { setMyPlayer, type MyPlayer } from "@scoutable/shared/lib/my-player-db";
import { matchRosterPlayer, rosterPlayerName, searchPlayers, type RosterPlayer } from "@scoutable/shared/lib/roster-match";

/** A player the list can offer: a roster row, with the team when it came from the catalogue. */
type Candidate = RosterPlayer & { teamName?: string };
type Via = "preselect" | "roster" | "search";

const SEARCH_LIMIT = 30;
const MEDIA_BASE = process.env.NEXT_PUBLIC_R2_PUBLIC_URL ?? null;
const NO_PLAYERS: RosterPlayer[] = [];

/** The whole league's players, read once per session and only when someone searches. */
let catalog: Promise<CatalogPlayer[]> | null = null;
function loadCatalog(): Promise<CatalogPlayer[]> {
  catalog ??= listCatalogPlayers(createClient()).catch((e) => {
    catalog = null;
    throw e;
  });
  return catalog;
}

function CandidateRow({
  player,
  selected,
  t,
  onSelect,
}: {
  player: Candidate;
  selected: boolean;
  t: PlayerCopy;
  onSelect: () => void;
}) {
  const name = rosterPlayerName(player);
  const meta = [player.shirtNumber ? t.number(player.shirtNumber) : null, player.teamName || null].filter(Boolean).join(" · ");
  return (
    <div
      {...pressable(onSelect)}
      role="option"
      aria-selected={selected}
      className={cn(
        "flex min-h-11 w-full cursor-default items-center gap-3 px-4 py-2 text-left outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection",
        selected && "bg-fill-2 hover:bg-fill-2",
      )}
    >
      <PlayerAvatar photoKey={player.photoKey} number={player.shirtNumber} name={name} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{name}</span>
        {meta && <span className="truncate text-callout text-muted-foreground">{meta}</span>}
      </span>
      <Check
        aria-hidden
        className={cn(
          "size-4 shrink-0 stroke-[2.5] text-foreground transition-[opacity,transform] duration-150",
          selected ? "scale-100 opacity-100" : "scale-75 opacity-0",
        )}
      />
    </div>
  );
}

/**
 * A roster player as a portrait tile (Strava's follow step, Airbnb's photos):
 * the league photo fills it, the number and name sit on a shade at the foot.
 * The chosen one is outlined in ink. No photo: the number large on a fill.
 */
function PlayerTile({ player, selected, onSelect }: { player: Candidate; selected: boolean; onSelect: () => void }) {
  const [broken, setBroken] = useState(false);
  const name = rosterPlayerName(player);
  const photo = broken ? null : playerPhotoUrl(MEDIA_BASE, player.photoKey, "L1");
  return (
    <div
      {...pressable(onSelect)}
      role="option"
      aria-selected={selected}
      aria-label={name}
      className={cn(
        "group relative aspect-[4/5] cursor-default overflow-hidden rounded-[14px] bg-fill-2 outline-none transition-transform duration-150 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      )}
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- league photos from the media bucket, sized by CSS
        <img
          src={photo}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
          className="absolute inset-0 size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <span className="type-hero absolute inset-0 flex items-center justify-center text-[64px] text-muted-foreground/50">
          {player.shirtNumber ?? ""}
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-3 pt-10 pb-2.5 text-white">
        {player.shirtNumber && <span className="type-hero block text-[22px] leading-none">{player.shirtNumber}</span>}
        <span className="mt-0.5 block text-[14px] leading-tight font-semibold [overflow-wrap:anywhere]">{name}</span>
      </span>
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0 rounded-[14px] transition-shadow duration-150",
          selected ? "shadow-[inset_0_0_0_3px_var(--foreground)]" : "shadow-[inset_0_0_0_1px_rgb(0_0_0/0.06)]",
        )}
      />
    </div>
  );
}

/**
 * "Who are you?": the player picks themself from the league catalogue. The
 * team they chose in the team step narrows it to that roster, with the player
 * whose name is the account's name offered first; anyone else searches the
 * whole league. Saving writes my_players, the account's one league player.
 */
export function ClaimPlayer({
  t,
  changing,
  onClaimed,
}: {
  t: PlayerCopy;
  /** Replacing an earlier answer (for the analytics only). */
  changing: boolean;
  /** With the league photo, for the first run's last screen. */
  onClaimed: (player: MyPlayer, photoUrl: string | null) => void;
}) {
  const { profile } = useAuth();
  const { choices, loaded: teamsLoaded } = useMyTeam();
  const team = choices.find((c) => c.team)?.team ?? null;

  const [loadedRoster, setLoadedRoster] = useState<{ teamId: string; players: RosterPlayer[] } | null>(null);
  const [selected, setSelected] = useState<{ player: Candidate; via: Via } | null>(null);
  const [dismissedGuess, setDismissedGuess] = useState(false);
  const [query, setQuery] = useState("");
  const [all, setAll] = useState<CatalogPlayer[] | null>(null);
  const [searchState, setSearchState] = useState<"idle" | "loading" | "failed">("idle");
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    if (!team) return;
    let cancelled = false;
    listLeagueTeamRoster(createClient(), team.id).then((r) => {
      if (!cancelled) setLoadedRoster({ teamId: team.id, players: r.players });
    });
    return () => {
      cancelled = true;
    };
  }, [team]);
  // No team picked: straight to search. A team: its roster once it has loaded.
  const roster: RosterPlayer[] | null = !teamsLoaded
    ? null
    : !team
      ? NO_PLAYERS
      : loadedRoster?.teamId === team.id
        ? loadedRoster.players
        : null;

  const guess = useMemo(
    () => (roster && !dismissedGuess ? matchRosterPlayer(profile?.fullName, roster) : null),
    [roster, dismissedGuess, profile?.fullName],
  );
  const guessPhoto = guess ? playerPhotoUrl(MEDIA_BASE, guess.photoKey, "L1") : null;
  const guessColour = useTeamColour(guessPhoto);
  const rosterSorted = useMemo(
    () => [...(roster ?? [])].sort((a, b) => rosterPlayerName(a).localeCompare(rosterPlayerName(b), "sv")),
    [roster],
  );

  function startSearch() {
    if (all || searchState === "loading") return;
    setSearchState("loading");
    loadCatalog()
      .then((players) => {
        setAll(players);
        setSearchState("idle");
      })
      .catch(() => setSearchState("failed"));
  }

  const results = useMemo(() => (all ? searchPlayers(all, query).slice(0, SEARCH_LIMIT) : []), [all, query]);

  async function confirm(choice: { player: Candidate; via: Via }) {
    setSaving(true);
    setSaveFailed(false);
    const mine: MyPlayer = {
      personId: choice.player.personId,
      name: rosterPlayerName(choice.player),
      number: choice.player.shirtNumber,
    };
    try {
      await setMyPlayer(createClient(), mine);
      trackEvent("player_claimed", { via: choice.via, changed: changing });
      onClaimed(mine, playerPhotoUrl(MEDIA_BASE, choice.player.photoKey, "L1"));
    } catch {
      setSaveFailed(true);
      setSaving(false);
    }
  }

  const confirmBar = (choice: { player: Candidate; via: Via } | null) => (
    <div className="flex flex-col gap-2 pt-3">
      <Button size="xl" disabled={!choice || saving} onClick={() => choice && confirm(choice)}>
        {saving && <Loader2 className="animate-spin" />}
        {saving ? t.saving : t.confirm}
      </Button>
      {saveFailed && (
        <p role="status" className="text-center text-callout text-destructive">
          {t.saveFailed}
        </p>
      )}
    </div>
  );

  if (!teamsLoaded || roster === null) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
      </div>
    );
  }

  return (
    <div className="space-y-7">
      {guess ? (
        <section>
          <GroupHeader title={t.suggestedHeader} />
          <PlayerCard
            name={rosterPlayerName(guess)}
            number={guess.shirtNumber}
            photoUrl={guessPhoto}
            colour={guessColour}
            teamName={team?.name ?? null}
            leagueName={team?.leagueName ?? null}
            crestUrl={team?.logoUrl ?? null}
          />
          {confirmBar({ player: { ...guess, teamName: team?.name }, via: "preselect" })}
          <Button variant="ghost" className="mt-1 w-full" onClick={() => setDismissedGuess(true)}>
            {t.notMe}
          </Button>
        </section>
      ) : (
        rosterSorted.length > 0 &&
        team && (
          <section>
            <GroupHeader title={t.rosterHeader(team.name)} />
            <div role="listbox" aria-label={t.rosterHeader(team.name)} className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {rosterSorted.map((p) => (
                <PlayerTile
                  key={p.personId}
                  player={p}
                  selected={selected?.player.personId === p.personId}
                  onSelect={() => setSelected({ player: { ...p, teamName: team.name }, via: "roster" })}
                />
              ))}
            </div>
            {selected?.via === "roster" && (
              <div className="sticky bottom-[var(--tab-bar-height,0px)] z-10 -mx-5 bg-background px-5 pb-3">{confirmBar(selected)}</div>
            )}
          </section>
        )
      )}

      <section>
        <GroupHeader title={t.searchHeader} />
        <SearchField
          value={query}
          onFocus={startSearch}
          onChange={(e) => {
            setQuery(e.target.value);
            startSearch();
          }}
          placeholder={t.searchPlaceholder}
          aria-label={t.searchHeader}
          spellCheck={false}
          autoCorrect="off"
          autoComplete="off"
        />
        {searchState === "loading" && query.trim() && (
          <p className="px-1 pt-3 text-callout text-muted-foreground">{t.searchLoading}</p>
        )}
        {searchState === "failed" && (
          <Callout tone="warning" className="mt-3" action={<Button variant="ghost" size="sm" onClick={startSearch}>{t.tryAgain}</Button>}>
            {t.searchFailed}
          </Callout>
        )}
        {all && query.trim() && (
          <div className="pt-3">
            {results.length > 0 ? (
              <div role="listbox" aria-label={t.searchHeader} className="-mx-4 divide-y divide-separator border-y border-separator">
                {results.map((p) => (
                  <CandidateRow
                    key={`${p.personId}-${p.leagueTeamId ?? ""}`}
                    player={p}
                    t={t}
                    selected={selected?.player.personId === p.personId}
                    onSelect={() => setSelected({ player: p, via: "search" })}
                  />
                ))}
              </div>
            ) : (
              <p className="px-1 text-callout text-muted-foreground">{t.noMatch(query.trim())}</p>
            )}
            {selected?.via === "search" && confirmBar(selected)}
          </div>
        )}
        <GroupFooter className="pt-4">
          <span className="font-medium text-foreground">{t.notFoundHeader}</span> {t.notFoundBody}
        </GroupFooter>
      </section>


    </div>
  );
}
