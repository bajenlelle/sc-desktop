"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, MessageCircle, Share } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/group";
import { PlayerCard } from "@/components/my-games/player-card";
import { SeasonNumbers } from "@/components/my-games/season-numbers";
import { FormChart } from "@/components/my-games/form-chart";
import { GameLog, useAskCoach } from "@/components/my-games/game-log";
import { useTeamColour } from "@/components/my-games/use-team-colour";
import { ShareCardDialog } from "@/components/my-games/share-card";
import { displayFont } from "@/lib/display-font";
import { paintGameCard, paintSeasonCard, type StoryPlayer } from "@/lib/story-card";
import { rankLabel } from "@scoutable/shared/lib/player-ranks";
import { createClient } from "@/lib/supabase/client";
import { trackEvent } from "@/lib/analytics";
import type { PlayerCopy, PlayerLang } from "@/lib/player-copy";
import { getGeniusPlayerGames } from "@scoutable/shared/lib/genius-client";
import { fetchPlayerPhotos, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import {
  doubleDoubles,
  formBars,
  latestNumber,
  mainSeason,
  playerAverages,
  playerGames,
  record,
  seasonBest,
  type PlayerGame,
  type PlayerGamesResponse,
} from "@scoutable/shared/lib/player-games";
import { gameRebounds } from "@scoutable/shared/lib/stat-lines";
import type { MyPlayer } from "@scoutable/shared/lib/my-player-db";

const MEDIA_BASE = process.env.NEXT_PUBLIC_R2_PUBLIC_URL ?? null;

function ourSide(game: PlayerGame) {
  const g = game.team.game;
  return game.team.isHome ? g.homeTeamInfo : g.awayTeamInfo;
}

/** The season best as a moment of its own: the number large in team colour, one sentence beside it. */
function SeasonBest({ game, t, longDate }: { game: PlayerGame; t: PlayerCopy; longDate: Intl.DateTimeFormat }) {
  const line = game.line!;
  const extra = t.bestWith(gameRebounds(line) ?? 0, line.ast ?? 0);
  return (
    <section className="flex items-center gap-4 border-y border-separator px-0.5 py-4">
      <span
        className="font-[family-name:var(--font-display)] text-[64px] leading-[0.85] font-black tabular-nums [font-stretch:62%] transition-colors duration-500"
        style={{ color: "var(--team)" }}
      >
        {line.pts}
      </span>
      <p className="min-w-0 text-body text-foreground">
        {t.bestTitle(game.team.opponent.name)}
        {extra ? `, ${extra}.` : "."}
        <span className="block text-callout text-muted-foreground">
          {t.bestMeta(longDate.format(new Date(game.team.game.rawStartDateTime)), game.team.result === "W", `${game.team.ours}–${game.team.theirs}`)}
        </span>
      </p>
    </section>
  );
}

/** The ask for video, once, at the end: the team colour carrying the one action. */
function VideoBand({ latest, t }: { latest: PlayerGame | null; t: PlayerCopy }) {
  const { ask, feedback } = useAskCoach(t);
  return (
    <section className="space-y-3">
      <div
        className="rounded-[18px] px-5 pt-5 pb-4 transition-colors duration-500"
        style={{ background: "var(--team)", color: "var(--team-ink)" }}
      >
        <p className="text-[19px] leading-tight font-semibold">{t.bandTitle}</p>
        <p className="mt-1 text-callout leading-snug opacity-90">{t.bandBody}</p>
        {latest && (
          <button
            type="button"
            onClick={() => ask(latest.team.opponent.name)}
            className="mt-4 flex items-center gap-1.5 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-[#111] outline-none transition-transform duration-100 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <MessageCircle className="size-4" />
            {t.askCoach}
          </button>
        )}
      </div>
      {feedback}
    </section>
  );
}

/** "Your games": the claimed player's season as a card, three numbers, the form, the best game and the log. */
export function MyGamesList({ player, t, lang }: { player: MyPlayer; t: PlayerCopy; lang: PlayerLang }) {
  // One load per player and attempt; "Try again" bumps the attempt. Loading is
  // derived (no result for this key yet), so the effect only sets state when a
  // request settles.
  const [attempt, setAttempt] = useState(0);
  const key = `${player.personId}#${attempt}`;
  const [result, setResult] = useState<{ key: string; data: PlayerGamesResponse | null } | null>(null);
  const [photo, setPhoto] = useState<{ personId: string; key: string | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [card, setCard] = useState<{ kind: "season" } | { kind: "game"; game: PlayerGame } | null>(null);
  const viewedRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getGeniusPlayerGames(createClient(), player.personId).then((res) => {
      if (cancelled) return;
      setResult({ key, data: res.ok ? res.data : null });
      if (res.ok && viewedRef.current !== player.personId) {
        viewedRef.current = player.personId;
        const list = playerGames(res.data);
        trackEvent("my_games_viewed", {
          games: list.length,
          played: list.filter((g) => g.status === "played").length,
          unknown: list.filter((g) => g.status === "unknown").length,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [key, player.personId]);

  useEffect(() => {
    let cancelled = false;
    fetchPlayerPhotos(createClient(), [player.personId]).then((m) => {
      if (!cancelled) setPhoto({ personId: player.personId, key: m.get(player.personId) ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [player.personId]);

  const settled = result?.key === key ? result : null;
  const data = settled?.data ?? null;
  const failed = settled !== null && settled.data === null;
  const games = useMemo(() => (data ? playerGames(data) : null), [data]);
  const season = useMemo(() => (data ? mainSeason(data) : null), [data]);
  const photoKey = photo?.personId === player.personId ? photo.key : null;
  const photoUrl = playerPhotoUrl(MEDIA_BASE, photoKey, "L1");
  const latest = games?.[0] ?? null;
  const teamName = latest ? ourSide(latest).names.short : null;
  const colour = useTeamColour(photoUrl);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  const shortDate = useMemo(() => new Intl.DateTimeFormat(lang === "sv" ? "sv-SE" : "en-GB", { day: "numeric", month: "short" }), [lang]);
  const longDate = useMemo(() => new Intl.DateTimeFormat(lang === "sv" ? "sv-SE" : "en-GB", { day: "numeric", month: "long" }), [lang]);
  const averages = games ? playerAverages(games) : null;
  const best = games ? seasonBest(games) : null;
  const rec = games ? record(games) : null;

  const number = player.number ?? (games ? latestNumber(games) : null);
  const storyPlayer: StoryPlayer = {
    name: player.name,
    number,
    photoUrl,
    colour,
    meta: [teamName, season?.leagueName].filter(Boolean).join(" · "),
    crestUrl: latest ? ourSide(latest).icon || null : null,
  };
  const fileBase = player.name.toLowerCase().replace(/[^a-z0-9åäö]+/gi, "-").replace(/^-|-$/g, "") || "scoutable";
  const fmt1 = (v: number | null) =>
    v === null ? "–" : v.toLocaleString(lang === "sv" ? "sv-SE" : "en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function paintCard(canvas: HTMLCanvasElement): Promise<void> {
    const family = displayFont.style.fontFamily;
    if (card?.kind === "game") {
      const g = card.game;
      const l = g.line!;
      return paintGameCard(canvas, family, {
        player: storyPlayer,
        points: l.pts,
        pointsLabel: t.gamePointsLabel(g.team.opponent.name),
        line: t.gameLineLong(gameRebounds(l) ?? 0, l.ast ?? 0, l.stl ?? 0, l.blk ?? 0),
        meta: t.gameMeta(g.team.result === "W", `${g.team.ours}–${g.team.theirs}`, longDate.format(new Date(g.team.game.rawStartDateTime))),
        badge: best === g ? t.seasonBestBadge : null,
        footer: season?.leagueName ?? "",
      });
    }
    const ranks = season?.ranks ?? {};
    return paintSeasonCard(canvas, family, {
      player: storyPlayer,
      numbers: (["ppg", "rpg", "apg"] as const).map((k) => {
        const label = rankLabel(ranks[k]);
        return { value: fmt1(averages?.[k] ?? null), label: t.statShort[k], rank: label ? t.rank(label) : null };
      }),
      bars: games ? formBars(games) : [],
      footer: season ? t.seasonFooter(season.seasonId.replace("-", "/"), season.leagueName ?? "") : "",
    });
  }

  function openCard(next: { kind: "season" } | { kind: "game"; game: PlayerGame }) {
    setCard(next);
    trackEvent("story_card_opened", { kind: next.kind });
  }

  function toggle(g: PlayerGame) {
    const id = g.team.game.uuid;
    const opening = openId !== id;
    setOpenId(opening ? id : null);
    if (opening) trackEvent("my_game_opened", { status: g.status });
  }

  function pick(id: string) {
    setOpenId(id);
    document.getElementById(`game-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="space-y-9" style={{ ["--team" as string]: colour.hex, ["--team-ink" as string]: colour.ink }}>
      <div className="space-y-3">
      <PlayerCard
        name={player.name}
        number={number}
        photoUrl={photoUrl}
        colour={colour}
        teamName={teamName}
        leagueName={season?.leagueName ?? null}
        crestUrl={latest ? ourSide(latest).icon || null : null}
      />
      {games && averages && (
        <Button variant="ghost" className="w-full" onClick={() => openCard({ kind: "season" })}>
          <Share />
          {t.shareSeason}
        </Button>
      )}
      </div>

      {failed && (
        <Callout tone="warning" action={<Button variant="ghost" size="sm" onClick={retry}>{t.tryAgain}</Button>}>
          {t.gamesFailed}
        </Callout>
      )}

      {!failed && games === null && (
        <div className="flex items-center justify-center gap-2 py-10 text-callout text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t.loadingGames}
        </div>
      )}

      {games && averages && (
        <SeasonNumbers
          averages={averages}
          ranks={season?.ranks ?? {}}
          leagueName={season?.leagueName ?? null}
          season={season?.season ?? null}
          doubleDoubles={doubleDoubles(games)}
          t={t}
          lang={lang}
        />
      )}

      {games && games.some((g) => g.status === "played") && <FormChart bars={formBars(games)} t={t} onPick={pick} />}

      {best && <SeasonBest game={best} t={t} longDate={longDate} />}

      {games && (
        <section>
          <div className="flex items-baseline justify-between px-0.5 pb-3">
            <h3 className="text-subheadline font-semibold text-muted-foreground">{t.seasonHeader}</h3>
            {rec && <span className="text-callout text-muted-foreground">{t.logMeta(games.length, rec.wins, rec.losses)}</span>}
          </div>
          {games.length === 0 ? (
            <p className="border-y border-separator py-8 text-center text-callout text-muted-foreground">{t.noGames}</p>
          ) : (
            <GameLog
              games={games}
              openId={openId}
              onToggle={toggle}
              onShare={(g) => openCard({ kind: "game", game: g })}
              t={t}
              dateFormat={shortDate}
            />
          )}
        </section>
      )}

      {games && <VideoBand latest={latest} t={t} />}

      <ShareCardDialog
        open={card !== null}
        onOpenChange={(o) => {
          if (!o) setCard(null);
        }}
        kind={card?.kind ?? "season"}
        fileName={`${fileBase}${card?.kind === "game" ? `-${card.game.team.game.uuid}` : ""}.png`}
        paint={paintCard}
        colour={colour.hex}
        t={t}
      />
    </div>
  );
}
