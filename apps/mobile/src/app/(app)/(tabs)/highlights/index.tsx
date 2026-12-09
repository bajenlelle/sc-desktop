/**
 * Me: the player's own page, the web's /my-games on the phone (route kept as
 * /highlights so deep links and notifications still land). First "Who are
 * you?" (pick yourself from your team's roster, saved in `my_players`, the
 * row the web and the desktop share), then your season: the card, three
 * numbers with your place in the league, your highs, your form and every game
 * with your line. Under it the reason to get the desktop app: a real
 * highlight playing as a 9:16 loop and how to get one of your own.
 *
 * App Store 3.1.1 / 3.1.3: this screen reads club and league data only (the
 * team the player picked, its roster, the player's games from the league's
 * public statistics), never plan tier or personal-space content, and unlocks
 * nothing. No outbound link either: a link to anywhere on scoutable.se is two
 * taps from the price list, and "no calls to action for purchase outside of
 * the app" is the condition the 3.1.3(f) exemption rests on. The desktop
 * lines are an instruction to act on later, from a computer; the loop is a
 * media file on scoutable.se, fetched, not linked. Don't turn them into a
 * button. (Build 3 was rejected for both: a list unlocked by a web purchase
 * and a CTA pointing at the marketing page.)
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, View, useWindowDimensions } from "react-native";
import { router, useIsFocused } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { PLAYER_COPY } from "@scoutable/shared/lib/player-copy";
import { pointsRecord } from "@scoutable/shared/lib/game-log-lines";
import {
  doubleDoubles,
  formBars,
  latestNumber,
  mainSeason,
  playerAverages,
  playerGames,
  recentForm,
  record,
  seasonHighs,
  type PlayerGame,
} from "@scoutable/shared/lib/player-games";
import { highlightsOpened } from "@scoutable/shared/lib/highlight-nudge";
import { rosterPlayerName, searchPlayers, type RosterPlayer } from "@scoutable/shared/lib/roster-match";
import { listCatalogPlayers, type CatalogPlayer } from "@scoutable/shared/lib/league-players-db";
import { supabase } from "@/lib/supabase";
import { SearchField } from "@/components/ui/SearchField";
import { MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { updateNudgeMemory, useNudgeMemory } from "@/lib/highlight-nudge-store";
import { trackEvent } from "@/lib/analytics";
import { useCopy, useLang } from "@/lib/i18n";
import { ME_COPY } from "@/lib/i18n/messages/me";
import { useMyPlayerGames } from "@/lib/use-my-player-games";
import { successHaptic } from "@/lib/haptics";
import { timing } from "@/lib/motion";
import { titleStyle } from "@/lib/fonts";
import { useThemeColors } from "@/lib/theme-context";
import { Screen } from "@/components/shell/Screen";
import { Material } from "@/components/shell/Material";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { Text } from "@/components/ui/Text";
import { ReelLoop } from "@/components/highlights/ReelLoop";
import { PlayerCard } from "@/components/me/PlayerCard";
import { ClaimDone, ClaimHeader, RosterGrid } from "@/components/me/Claim";
import { NotListed } from "@/components/me/NotListed";
import { useAuth } from "@/lib/auth-context";
import { FormBars, GameDetail, GameLog, SeasonHighs, SeasonNumbers, SectionHead } from "@/components/me/SeasonParts";
import { oneDecimal } from "@/lib/format-lang";

// Twelve seconds of a real highlight, 640×1136, no audio track (sc-landing public/videos), and its first frame.
const REEL_URL = "https://scoutable.se/videos/highlights-pedro.mp4";
const REEL_POSTER_URL = "https://scoutable.se/posters/highlights-pedro.jpg";

// Reanimated views ignore className, so their gaps go in style.
/** The web's neutral when no jersey colour is read (use-team-colour.ts NEUTRAL). */
const JERSEY_NEUTRAL = "#1f2328";

const sectionIn = FadeIn.duration(timing.fadeIn * 2).reduceMotion(ReduceMotion.System);
const SEARCH_LIMIT = 24;

/** The league catalogue for "Search for your name", read once per session on first use (several thousand rows). */
let catalog: Promise<CatalogPlayer[]> | null = null;
function loadCatalog(): Promise<CatalogPlayer[]> {
  catalog ??= listCatalogPlayers(supabase).catch((e) => {
    console.error("[me] catalogue failed:", e);
    catalog = null;
    return [];
  });
  return catalog;
}

/**
 * "Who are you?" skipped, kept per account so the tab opens on Not listed until they look again or claim.
 * null until it is read, so the roster doesn't flash before Not listed.
 */
const skipKey = (userId: string) => `scoutable.claimSkipped.${userId}`;

function useClaimSkip(userId: string | undefined) {
  const [skipped, setSkipped] = useState<boolean | null>(null);
  useEffect(() => {
    setSkipped(null);
    if (!userId) return;
    let live = true;
    AsyncStorage.getItem(skipKey(userId))
      .then((v) => {
        if (live) setSkipped(v === "1");
      })
      .catch(() => {
        if (live) setSkipped(false);
      });
    return () => {
      live = false;
    };
  }, [userId]);
  function remember(value: boolean) {
    setSkipped(value);
    if (!userId) return;
    (value ? AsyncStorage.setItem(skipKey(userId), "1") : AsyncStorage.removeItem(skipKey(userId))).catch(() => {});
  }
  return [skipped, remember] as const;
}

export default function MeScreen() {
  const t = PLAYER_COPY[useLang()];
  const m = useCopy(ME_COPY);
  const { phase, claim, retry } = useMyPlayerGames();
  const { user } = useAuth();
  const [skipped, rememberSkip] = useClaimSkip(user?.id);
  // The web's rule (use-team-colour.ts): the jersey's colour read from the photo, else a neutral near-black, never a
  // colour guessed from the team's name. The phone can't read the photo's pixels yet, so it is the neutral for now;
  // what marks "yours" on the page (highs, record, form) is the text colour.
  const colors = useThemeColors();
  const tint = JERSEY_NEUTRAL;
  const accent = colors.foreground;
  const [chosen, setChosen] = useState<RosterPlayer | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{
    name: string;
    photoUrl: string | null;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [all, setAll] = useState<CatalogPlayer[] | null>(null);
  useEffect(() => {
    if (query.trim().length === 0 || all) return;
    let live = true;
    loadCatalog().then((list) => {
      if (live) setAll(list);
    });
    return () => {
      live = false;
    };
  }, [query, all]);
  const results = useMemo(() => (all && query.trim() ? searchPlayers(all, query).slice(0, SEARCH_LIMIT) : null), [all, query]);

  useVisitTracking(phase.kind === "ready");

  // The guess is chosen when the roster arrives.
  const guess = phase.kind === "claim" ? phase.guess : null;
  useEffect(() => {
    if (guess) setChosen((c) => c ?? guess);
  }, [guess]);

  async function confirm() {
    if (!chosen || saving) return;
    setSaving(true);
    try {
      await claim(chosen);
      rememberSkip(false);
      successHaptic();
      trackEvent("player_claimed", {
        guessed: guess?.personId === chosen.personId,
      });
      setDone({
        name: rosterPlayerName(chosen),
        photoUrl: playerPhotoUrl(MEDIA_BASE, chosen.photoKey, "L1"),
      });
    } catch (e) {
      console.error("[me] claim failed:", e);
      Alert.alert(t.saveFailed);
    } finally {
      setSaving(false);
    }
  }

  // The done screen outlives the switch from the claim to the season under it, so it lives above both.
  return (
    <>
      {body()}
      <ClaimDone visible={!!done} name={done?.name ?? ""} photoUrl={done?.photoUrl ?? null} tint={tint} t={t} onContinue={() => setDone(null)} />
    </>
  );

  function body() {
    if (phase.kind === "loading" || (phase.kind === "claim" && skipped === null)) {
      return (
        <Screen title={m.title} menu scroll={false}>
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator />
          </View>
        </Screen>
      );
    }

    if (phase.kind === "claim" && skipped && phase.team && phase.roster.length > 0) {
      return (
        <Screen title={m.title} menu contentClassName="pb-4">
          <NotListed t={t} how={m.reelHow} team={phase.team} onLookAgain={() => rememberSkip(false)} />
        </Screen>
      );
    }

    if (phase.kind === "claim") {
      const ordered = guess ? [guess, ...phase.roster.filter((p) => p.personId !== guess.personId)] : phase.roster;
      return (
        <Screen
          title={m.title}
          menu
          contentClassName="gap-6"
          bottom={
            phase.roster.length > 0 ? (
              // The page's material behind the action, so the grid scrolling under it doesn't show through.
              <View className="px-4 pt-3">
                <Material
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: 0,
                    bottom: -200,
                  }}
                />
                <Button size="xl" onPress={confirm} disabled={!chosen} loading={saving}>
                  {t.confirm}
                </Button>
                {/* Not in the list (another league, a new signing): the way on without picking anyone. */}
                <Button
                  variant="ghost"
                  onPress={() => {
                    trackEvent("player_claim_skipped", { app: "mobile" });
                    rememberSkip(true);
                  }}
                  disabled={saving}
                >
                  {t.claimSkip}
                </Button>
              </View>
            ) : undefined
          }
        >
          {!phase.team ? (
            <View className="gap-3 px-4 pt-2">
              <Text accessibilityRole="header" style={titleStyle(30)}>
                {m.noTeamTitle}
              </Text>
              <Text className="text-muted-foreground">{m.noTeamBody}</Text>
              <View className="pt-2">
                <Button size="xl" onPress={() => router.push("/profile/team")}>
                  {m.chooseTeam}
                </Button>
              </View>
            </View>
          ) : phase.roster.length === 0 ? (
            <View className="gap-3 px-4 pt-2">
              <Text accessibilityRole="header" style={titleStyle(30)}>
                {t.claimTitle}
              </Text>
              <Text className="text-muted-foreground">{m.emptyRoster}</Text>
            </View>
          ) : (
            <View>
              <ClaimHeader t={t} />
              <View className="px-4 pb-4">
                <SearchField
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t.searchPlaceholder}
                  accessibilityLabel={t.searchHeader}
                  returnKeyType="search"
                />
              </View>
              {query.trim() ? (
                results === null ? (
                  <Text variant="subheadline" className="px-4 py-6 text-center text-muted-foreground">
                    {t.searchLoading}
                  </Text>
                ) : results.length === 0 ? (
                  <Text variant="subheadline" className="px-4 py-6 text-center text-muted-foreground">
                    {t.noMatch(query.trim())}
                  </Text>
                ) : (
                  <RosterGrid roster={results} chosen={chosen?.personId ?? null} onChoose={setChosen} t={t} />
                )
              ) : (
                <RosterGrid roster={ordered} chosen={chosen?.personId ?? null} onChoose={setChosen} t={t} />
              )}
              <View className="gap-1 px-4 pt-6">
                <Text className="font-semibold">{t.notFoundHeader}</Text>
                <Text variant="subheadline" className="text-muted-foreground">
                  {t.notFoundBody}
                </Text>
              </View>
            </View>
          )}
          <DesktopReason />
        </Screen>
      );
    }

    return <Season phase={phase} retry={retry} tint={tint} accent={accent} />;
  }
}

function Season({
  phase,
  retry,
  tint,
  accent,
}: {
  phase: Extract<ReturnType<typeof useMyPlayerGames>["phase"], { kind: "ready" }>;
  retry: () => void;
  tint: string;
  /** What marks "yours" on the page: highs, the record, winning form bars. */
  accent: string;
}) {
  const lang = useLang();
  const t = PLAYER_COPY[lang];
  const m = useCopy(ME_COPY);
  const colors = useThemeColors();
  const [open, setOpen] = useState<PlayerGame | null>(null);
  const data = phase.data === "failed" ? null : phase.data;
  const games = useMemo(() => (data ? playerGames(data) : null), [data]);
  const season = useMemo(() => (data ? mainSeason(data) : null), [data]);
  const latest = games?.[0] ?? null;
  const ours = latest ? (latest.team.isHome ? latest.team.game.homeTeamInfo : latest.team.game.awayTeamInfo) : null;
  const teamName = ours?.names.short ?? null;
  const averages = games ? playerAverages(games) : null;
  const highs = games ? seasonHighs(games) : [];
  const form = games ? recentForm(games) : null;
  const rec = games ? record(games) : null;
  const number = phase.player.number ?? (games ? latestNumber(games) : null);
  const meta = [teamName, season?.leagueName].filter(Boolean).join(" · ");

  useEffect(() => {
    if (games)
      trackEvent("my_games_viewed", {
        games: games.length,
        played: games.filter((g) => g.status === "played").length,
        app: "mobile",
      });
  }, [games]);

  return (
    <Screen title={m.title} menu contentClassName="gap-9 pb-4">
      <View className="px-4 pt-2">
        <PlayerCard
          name={phase.player.name}
          number={number}
          photoUrl={phase.photoUrl}
          tint={tint}
          meta={meta}
          crestUrl={ours?.icon || null}
          accessibilityLabel={m.cardLabel(phase.player.name, number, teamName)}
        />
      </View>

      {phase.data === "failed" ? (
        <View className="gap-3 px-4">
          <Text className="text-muted-foreground">{t.gamesFailed}</Text>
          <View className="self-start">
            <Button variant="secondary" onPress={retry}>
              {t.tryAgain}
            </Button>
          </View>
        </View>
      ) : !games ? (
        <View className="flex-row items-center justify-center gap-2 py-6">
          <ActivityIndicator color={colors.mutedForeground} />
          <Text variant="subheadline" className="text-muted-foreground">
            {t.loadingGames}
          </Text>
        </View>
      ) : (
        <Animated.View entering={sectionIn} style={{ gap: 36 }}>
          {averages ? (
            <SeasonNumbers
              averages={averages}
              ranks={season?.ranks ?? {}}
              leagueName={season?.leagueName ?? null}
              season={season?.season ?? null}
              doubleDoubles={doubleDoubles(games)}
              t={t}
            />
          ) : null}
          {highs.length > 0 ? <SeasonHighs highs={highs} tint={accent} t={t} onPick={setOpen} /> : null}
          {games.some((g) => g.status === "played") ? (
            <FormBars
              bars={formBars(games)}
              tint={accent}
              t={t}
              sentence={form ? t.formSentence(form.games, oneDecimal(form.ppg, lang), form.diff, oneDecimal(Math.abs(form.diff), lang)) : null}
              onPick={(id) => setOpen(games.find((g) => g.team.game.uuid === id) ?? null)}
            />
          ) : null}
          <View>
            <SectionHead title={t.seasonHeader} note={rec ? t.logMeta(games.length, rec.wins, rec.losses) : null} />
            {games.length === 0 ? (
              <Text variant="subheadline" className="border-y border-separator py-8 text-center text-muted-foreground">
                {t.noGames}
              </Text>
            ) : (
              <GameLog games={games} record={pointsRecord(games)} tint={accent} t={t} onOpen={setOpen} />
            )}
          </View>
        </Animated.View>
      )}

      <DesktopReason />

      <Sheet visible={!!open} onClose={() => setOpen(null)} accessibilityLabel={open ? t.versus(open.team.opponent.name) : undefined}>
        {open ? <GameDetail game={open} t={t} noVideoHow={m.noVideoHow} /> : <View />}
      </Sheet>
    </Screen>
  );
}

/** Why get the desktop app: a real highlight playing, what it does, and how to get it (no link: see the header). */
function DesktopReason() {
  const m = useCopy(ME_COPY);
  const { width } = useWindowDimensions();
  const reelWidth = Math.min(150, Math.round(width * 0.36));
  return (
    <View className="flex-row items-center gap-4 border-t border-separator px-4 pt-6">
      <ReelLoop videoUrl={REEL_URL} posterUrl={REEL_POSTER_URL} width={reelWidth} accessibilityLabel={m.reelLabel} />
      <View className="min-w-0 flex-1 gap-2">
        <Text accessibilityRole="header" style={titleStyle(22)}>
          {m.reelTitle}
        </Text>
        <Text variant="subheadline">{m.reelBody}</Text>
        <Text variant="footnote" className="text-muted-foreground">
          {m.reelHow}
        </Text>
      </View>
    </View>
  );
}

/** Each visit counts for the highlight nudge (after two it retires the watch screen's card). */
function useVisitTracking(personalised: boolean) {
  const focused = useIsFocused();
  const nudge = useNudgeMemory();
  const visitRef = useRef(false);
  useEffect(() => {
    if (!focused) {
      visitRef.current = false;
      return;
    }
    if (!nudge.loaded || visitRef.current) return;
    visitRef.current = true;
    updateNudgeMemory(highlightsOpened);
    trackEvent("highlights_pitch_viewed", { personalised });
  }, [focused, nudge.loaded, personalised]);
}
