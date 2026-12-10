/**
 * The pictures and words a scouting report shares between its list row, the
 * feed's card, the page and the clip player: the scouted team's crest (from
 * the league catalogue by name, findClubCrest; initials on a neutral fill only
 * when the league has none), the faces of the players the coach picked
 * (league portraits from the report's own player sections), when the game is
 * in the reader's language, and what each kind of section is called.
 */
import { useEffect, useMemo } from "react";
import { View } from "react-native";
import { findClubCrest } from "@scoutable/shared/lib/club-crest";
import { MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { reportJumpItems, type ReportSection } from "@scoutable/shared/lib/scouting-report";
import type { Lang } from "@/lib/i18n";
import type { ReportsCopy } from "@/lib/i18n/messages/reports";
import { useReports } from "@/lib/reports-store";
import { useTeamCatalog } from "@/lib/my-team";
import { useThemeColors } from "@/lib/theme-context";
import { displayStyle } from "@/lib/fonts";
import { shortDate } from "@/lib/format-lang";
import { TeamCrest } from "@/components/TeamCrest";
import { PlayFace } from "@/components/media/PlayFace";
import { Text } from "@/components/ui/Text";

/** The scouted team's crest, matched by name in the league catalogue (one read per app session). */
export function useOpponentCrest(name: string | null | undefined): string | null {
  const { teams } = useTeamCatalog();
  return useMemo(() => (name && teams ? findClubCrest({ name, logoUrl: null }, { catalog: teams }) : null), [name, teams]);
}

export interface ReportFace {
  name: string;
  photoUrl: string | null;
  /** The shirt number, as published (the coach's override when set). */
  number: string | null;
}

/** The players a report's sections are about, in page order, with their league portraits. */
export function sectionFaces(sections: readonly ReportSection[], max = 3): ReportFace[] {
  return sections
    .filter((s) => s.player)
    .slice(0, max)
    .map((s) => ({ name: s.player!.name, photoUrl: playerPhotoUrl(MEDIA_BASE, s.player!.photoKey, "S1"), number: s.player!.number }));
}

/**
 * A listed report's key players. The list carries none, so the report's page
 * is fetched once (the store keeps it, and opening the report is then
 * instant); reading it records nothing for the coach.
 */
export function useReportFaces(id: string, max = 3): ReportFace[] {
  const { pageFor, loadReport } = useReports();
  const page = pageFor(id);
  useEffect(() => {
    if (!page) loadReport(id).catch(() => {});
  }, [id, page, loadReport]);
  return useMemo(() => (page?.valid ? sectionFaces(page.report.sections, max) : []), [page, max]);
}

/**
 * Up to three faces overlapping, each ringed in the page colour so the
 * overlap reads, with the shirt number on a small ink tab at the bottom of
 * each face: players know opponents by number, not by face.
 */
export function FaceStack({ faces, size = 28 }: { faces: ReportFace[]; size?: number }) {
  const colors = useThemeColors();
  if (faces.length === 0) return null;
  const tab = Math.round(size * 0.5);
  const overhang = Math.round(tab * 0.45);
  // Room for the tabs below, and as much above, so the faces stay on the row's centre line.
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ flexDirection: "row", paddingVertical: faces.some((f) => f.number) ? overhang : 0 }}>
      {faces.map((f, i) => (
        <View
          key={`${f.name}-${i}`}
          style={{ marginLeft: i === 0 ? 0 : -size * 0.3, borderRadius: size / 2 + 2, borderWidth: 2, borderColor: colors.background, zIndex: faces.length - i }}
        >
          <PlayFace name={f.name} photoUrl={f.photoUrl} size={size} />
          {f.number ? (
            <View
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: -overhang - 2,
                alignItems: "center",
              }}
            >
              <View
                style={{
                  minWidth: tab,
                  height: tab,
                  paddingHorizontal: 3,
                  borderRadius: 4,
                  backgroundColor: colors.foreground,
                  borderWidth: 1.5,
                  borderColor: colors.background,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  maxFontSizeMultiplier={1}
                  nums
                  numberOfLines={1}
                  style={[displayStyle(800), { fontSize: tab - 3, lineHeight: tab - 1, color: colors.background, includeFontPadding: false }]}
                >
                  {f.number}
                </Text>
              </View>
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

/** The crest on a neutral tile: the row's and the card's picture. */
export function CrestTile({ name, crest, size = 60 }: { name: string; crest: string | null; size?: number }) {
  return (
    <View
      accessible={false}
      className="items-center justify-center bg-fill-1"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.23) }}
    >
      <TeamCrest team={{ name, logoUrl: crest }} size={Math.round(size * 0.74)} />
    </View>
  );
}

function clock(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** When the game is: "I morgon 15:00", "lör 28 nov 15:00" (English alike), in the phone's time. */
export function gameWhen(at: string | null | undefined, t: ReportsCopy, lang: Lang, now: number = Date.now()): string | null {
  if (!at) return null;
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  const days = Math.round((startOfDay(ms) - startOfDay(now)) / 86_400_000);
  if (days === 0) return t.today(clock(d));
  if (days === 1) return t.tomorrow(clock(d));
  if (days === -1) return t.yesterday(clock(d));
  return t.onDay(t.days[d.getDay()], shortDate(at, lang), clock(d));
}

/** The game's time while it is still to come (until three hours after tip-off); null after. */
export function upcomingGameWhen(at: string | null | undefined, t: ReportsCopy, lang: Lang, now: number = Date.now()): string | null {
  if (!at) return null;
  const ms = Date.parse(at);
  if (Number.isNaN(ms) || ms < now - 3 * 60 * 60 * 1000) return null;
  return gameWhen(at, t, lang, now);
}

/** What a section is called: a player by number and last name, the rest by kind, a custom one by its own name. */
export function sectionLabel(section: ReportSection, t: ReportsCopy): string {
  if (section.player) return reportJumpItems([section])[0]?.label ?? section.player.name;
  if (section.kind === "custom") return section.title?.trim() || t.section.custom;
  return t.section[section.kind];
}

/**
 * The stats line the coach's desktop wrote ("Season averages · Superettan
 * Herr 2025/26 · 18 games"), with its fixed English words in Swedish; names
 * and seasons stay as written.
 */
export function statsContext(text: string, lang: Lang): string {
  if (lang !== "sv") return text;
  return text
    .replace(/^Season averages\b/, "Säsongssnitt")
    .replace(/^Against\b/, "Mot")
    .replace(/\b1 game\b/, "1 match")
    .replace(/\b(\d+) games\b/, "$1 matcher");
}
