/**
 * The Me tab's season, part by part, as the web's /my-games draws it: three
 * numbers with the player's place in the league under the one it belongs to,
 * the season highs, the form as bars with one plain sentence under them, the
 * game log with "Record" on the game it happened in, and a game's sheet.
 * Rows sit on the page between hairlines; the numbers are the pictures.
 */
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { Image } from "expo-image";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from "react-native-reanimated";
import { bestRank, rankLabel, type LeagueRank, type RankedStat } from "@scoutable/shared/lib/player-ranks";
import { gamePoints, gameShooting, gameSmallLine } from "@scoutable/shared/lib/game-log-lines";
import type { FormBar, LeagueSeasonLine, PlayerAverages, PlayerGame, SeasonHigh } from "@scoutable/shared/lib/player-games";
import { gameRebounds } from "@scoutable/shared/lib/stat-lines";

import type { PlayerCopy } from "@scoutable/shared/lib/player-copy";
import { rgba } from "@scoutable/shared/lib/theme-derived";
import { displayStyle } from "@/lib/fonts";
import { springs } from "@/lib/motion";
import { useLang } from "@/lib/i18n";
import { useThemeColors } from "@/lib/theme-context";
import { cn } from "@/lib/cn";
import { Text } from "@/components/ui/Text";
import { Tappable } from "@/components/ui/Tappable";
import { oneDecimal, shortDate } from "@/components/me/format";

/** A section's small heading, with an optional note at the right ("poäng per match"). */
export function SectionHead({ title, note }: { title: string; note?: string | null }) {
  return (
    <View className="flex-row items-baseline justify-between px-4 pb-2">
      <Text variant="subheadline" accessibilityRole="header" className="font-semibold text-muted-foreground">
        {title}
      </Text>
      {note ? (
        <Text variant="footnote" nums className="text-muted-foreground">
          {note}
        </Text>
      ) : null}
    </View>
  );
}

export function SeasonNumbers({
  averages,
  ranks,
  leagueName,
  season,
  doubleDoubles,
  t,
}: {
  averages: PlayerAverages;
  ranks: Partial<Record<RankedStat, LeagueRank>>;
  leagueName: string | null;
  season: LeagueSeasonLine | null;
  doubleDoubles: number;
  t: PlayerCopy;
}) {
  const lang = useLang();
  const stats: { key: "ppg" | "rpg" | "apg"; value: number | null }[] = [
    { key: "ppg", value: averages.ppg },
    { key: "rpg", value: averages.rpg },
    { key: "apg", value: averages.apg },
  ];
  const best = bestRank(ranks);
  const bestLabel = best ? rankLabel(best.rank) : null;
  const bestValue = best ? (season?.[best.stat] ?? null) : null;
  const headline =
    best && bestLabel && leagueName && bestValue !== null && bestValue !== undefined
      ? t.bestFact(best.stat, bestLabel, leagueName, oneDecimal(bestValue, lang))
      : null;
  const rest = [
    season && season.mpg !== null ? t.minutesFact(String(Math.round(season.mpg)), season.gs, season.gp) : null,
    doubleDoubles > 0 ? t.doubleDoubles(doubleDoubles) : null,
  ].filter(Boolean);
  return (
    <View className="px-4">
      <View className="flex-row gap-3">
        {stats.map(({ key, value }) => {
          const label = rankLabel(ranks[key]);
          return (
            <View key={key} className="flex-1" accessible accessibilityLabel={`${oneDecimal(value, lang)} ${t.statShort[key]}${label ? `, ${t.rank(label)}` : ""}`}>
              <Text maxFontSizeMultiplier={1.2} nums style={[displayStyle(800), { fontSize: 50, lineHeight: 50, paddingTop: 4 }]}>
                {oneDecimal(value, lang)}
              </Text>
              <Text variant="subheadline" className="mt-1 text-muted-foreground">
                {t.statShort[key]}
              </Text>
              {label ? (
                <Text variant="subheadline" className="font-semibold">
                  {t.rank(label)}
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>
      {headline || rest.length > 0 ? (
        <Text className="mt-4 text-muted-foreground">
          {headline ? <Text className="font-semibold text-foreground">{headline} </Text> : null}
          {rest.join(" ")}
        </Text>
      ) : null}
    </View>
  );
}

export function SeasonHighs({ highs, tint, t, onPick }: { highs: SeasonHigh[]; tint: string; t: PlayerCopy; onPick: (g: PlayerGame) => void }) {
  const lang = useLang();
  return (
    <View>
      <SectionHead title={t.highsHeader} />
      <View className="border-t border-separator">
        {highs.map((h) => (
          <Tappable
            key={h.stat}
            scaleTo={1}
            accessibilityRole="button"
            accessibilityLabel={`${h.value} ${t.highStat[h.stat]}, ${t.highAgainst(h.game.team.opponent.name, shortDate(h.game.team.game.rawStartDateTime, lang))}`}
            onPress={() => onPick(h.game)}
            className={({ pressed }) => cn("flex-row items-center gap-4 border-b border-separator px-4 py-2.5", pressed && "bg-fill-2")}
          >
            <Text maxFontSizeMultiplier={1.2} nums style={[displayStyle(800), { width: 52, textAlign: "right", fontSize: 40, lineHeight: 42, paddingTop: 4, color: tint }]}>
              {h.value}
            </Text>
            <View className="min-w-0 flex-1">
              <Text className="font-semibold">{t.highStat[h.stat]}</Text>
              <Text variant="subheadline" numberOfLines={1} className="text-muted-foreground">
                {t.highAgainst(h.game.team.opponent.name, shortDate(h.game.team.game.rawStartDateTime, lang))}
              </Text>
            </View>
          </Tappable>
        ))}
      </View>
    </View>
  );
}

const BAR_H = 96;

function Bar({ bar, max, index, tint, onPress, label }: { bar: FormBar; max: number; index: number; tint: string; onPress: () => void; label: string }) {
  const colors = useThemeColors();
  const grow = useSharedValue(0);
  useEffect(() => {
    grow.value = withDelay(120 + index * 22, withSpring(1, springs.standard));
  }, [grow, index]);
  const h = bar.pts === null ? 3 : Math.max(6, (bar.pts / max) * BAR_H);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - grow.value) * h * 0.5 }, { scaleY: grow.value }] }));
  const fill = bar.pts === null ? colors.separatorStrong : bar.result === "W" ? tint : rgba(tint, 0.3);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ flex: 1, height: "100%", justifyContent: "flex-end", alignItems: "center" }}>
      {bar.best && bar.pts !== null ? (
        <Text maxFontSizeMultiplier={1} nums style={[displayStyle(800), { fontSize: 14, lineHeight: 15, marginBottom: 3 }]}>
          {bar.pts}
        </Text>
      ) : null}
      <Animated.View style={[{ width: "100%", height: h, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: fill }, style]} />
    </Pressable>
  );
}

export function FormBars({
  bars,
  tint,
  t,
  sentence,
  onPick,
}: {
  bars: FormBar[];
  tint: string;
  t: PlayerCopy;
  sentence: string | null;
  onPick: (id: string) => void;
}) {
  const max = Math.max(1, ...bars.map((b) => b.pts ?? 0));
  return (
    <View>
      <SectionHead title={t.formTitle} note={t.formUnit} />
      <View className="mx-4 flex-row items-end border-b border-separator" style={{ height: BAR_H + 22, gap: 5 }}>
        {bars.map((b, i) => (
          <Bar
            key={b.id}
            bar={b}
            max={max}
            index={i}
            tint={tint}
            onPress={() => onPick(b.id)}
            label={b.pts === null ? t.didNotPlay : `${b.pts} ${t.stat("pts", b.pts)}`}
          />
        ))}
      </View>
      <View className="flex-row gap-4 px-4 pt-2">
        <Legend colour={tint} label={t.win} />
        <Legend colour={rgba(tint, 0.3)} label={t.loss} />
      </View>
      {sentence ? <Text className="px-4 pt-3">{sentence}</Text> : null}
    </View>
  );
}

function Legend({ colour, label }: { colour: string; label: string }) {
  return (
    <View className="flex-row items-center gap-1.5">
      <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: colour }} />
      <Text variant="footnote" className="text-muted-foreground">
        {label}
      </Text>
    </View>
  );
}

/** The season game by game: date, crest, opponent with the small line, result, and the points large at the right. */
export function GameLog({ games, record, tint, t, onOpen }: { games: PlayerGame[]; record: number; tint: string; t: PlayerCopy; onOpen: (g: PlayerGame) => void }) {
  const lang = useLang();
  return (
    <View className="border-t border-separator">
      {games.map((g) => {
        const pts = gamePoints(g);
        const won = g.team.result === "W";
        const isRecord = pts !== null && record > 0 && pts === record;
        const result = won ? t.won : g.team.result === "L" ? t.lost : t.tied;
        return (
          <Tappable
            key={g.team.game.uuid}
            scaleTo={1}
            accessibilityRole="button"
            accessibilityLabel={[
              shortDate(g.team.game.rawStartDateTime, lang),
              t.versus(g.team.opponent.name),
              `${result} ${g.team.ours}–${g.team.theirs}`,
              pts !== null ? `${pts} ${t.stat("pts", pts)}` : gameSmallLine(g, t),
              isRecord ? t.recordShort : null,
            ]
              .filter(Boolean)
              .join(", ")}
            onPress={() => onOpen(g)}
            className={({ pressed }) => cn("min-h-[62px] flex-row items-center gap-2.5 border-b border-separator px-4 py-2.5", pressed && "bg-fill-2")}
          >
            <Text variant="footnote" nums numberOfLines={1} className="text-muted-foreground" style={{ width: 44 }}>
              {shortDate(g.team.game.rawStartDateTime, lang)}
            </Text>
            <Crest url={g.team.opponent.icon} size={24} />
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1} className="font-semibold">
                {g.team.opponent.name}
              </Text>
              <Text variant="footnote" numberOfLines={1} className="text-muted-foreground">
                {gameSmallLine(g, t)}
              </Text>
            </View>
            <Text variant="footnote" nums className="text-muted-foreground">
              <Text variant="footnote" className={won ? "font-bold" : undefined} style={won ? { color: tint } : undefined}>
                {result}
              </Text>{" "}
              {g.team.ours}–{g.team.theirs}
            </Text>
            <View style={{ width: 44, alignItems: "flex-end" }}>
              <Text maxFontSizeMultiplier={1.2} nums style={[displayStyle(800), { fontSize: 28, lineHeight: 29, paddingTop: 3 }, isRecord ? { color: tint } : null]}>
                {pts ?? "–"}
              </Text>
              {isRecord ? (
                <Text maxFontSizeMultiplier={1} style={{ fontSize: 9, lineHeight: 10, fontWeight: "700", letterSpacing: 0.5, textTransform: "uppercase", color: tint }}>
                  {t.recordShort}
                </Text>
              ) : null}
            </View>
          </Tappable>
        );
      })}
    </View>
  );
}

export function Crest({ url, size }: { url: string | null | undefined; size: number }) {
  const colors = useThemeColors();
  if (!url) return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.fill2 }} />;
  return <Image source={{ uri: url }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: "#ffffff" }} contentFit="contain" />;
}

/** A game's sheet: the score, the line in words, the shooting, and what video would bring. */
export function GameDetail({ game, t, noVideoHow }: { game: PlayerGame; t: PlayerCopy; noVideoHow: string }) {
  const lang = useLang();
  const pts = gamePoints(game);
  const l = game.line;
  const won = game.team.result === "W";
  const shots = game.status === "played" && l ? t.shooting(gameShooting(l)) : "";
  return (
    <View className="gap-4 px-4 pb-2">
      <View className="flex-row items-center gap-3">
        <Crest url={game.team.opponent.icon} size={40} />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="font-semibold">
            {t.versus(game.team.opponent.name)}
          </Text>
          <Text variant="subheadline" nums className="text-muted-foreground">
            {t.gameMeta(won, `${game.team.ours}–${game.team.theirs}`, shortDate(game.team.game.rawStartDateTime, lang))}
          </Text>
        </View>
      </View>
      {pts !== null && l ? (
        <View>
          <Text maxFontSizeMultiplier={1.2} nums style={[displayStyle(800), { fontSize: 64, lineHeight: 62, paddingTop: 6 }]}>
            {pts}
          </Text>
          <Text variant="subheadline" className="text-muted-foreground">
            {t.gamePointsLabel(game.team.opponent.name)}
          </Text>
          <Text className="mt-2">{t.gameLineLong(gameRebounds(l) ?? 0, l.ast ?? 0, l.stl ?? 0, l.blk ?? 0)}</Text>
          {shots ? (
            <Text variant="subheadline" nums className="mt-1 text-muted-foreground">
              {shots}
            </Text>
          ) : null}
        </View>
      ) : (
        <Text className="text-muted-foreground">{gameSmallLine(game, t)}</Text>
      )}
      <View className="gap-0.5 border-t border-separator pt-3">
        <Text className="font-semibold">{t.noVideoTitle}</Text>
        <Text variant="subheadline" className="text-muted-foreground">
          {noVideoHow}
        </Text>
      </View>
    </View>
  );
}
