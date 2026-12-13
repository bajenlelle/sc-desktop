/**
 * A scouting report in a list: a row on the Reports page, and a larger card
 * on top of the playlists feed. Both have the same picture: the scouted
 * team's crest on a neutral tile, and the faces of the players the coach
 * picked. The team's name in the title face, one meta line (who sent it and
 * how far the reader has watched, or when the game is), and an ink bar for
 * progress. A dot while it is unread. The feed's card shows only until the
 * game is played and the report read (featuredReport). A coach's own
 * reports use the same row (SentReportRow), saying who it reached.
 */
import { View } from "react-native";
import {
  inboxProgress,
  inboxReportName,
  sentReach,
  type InboxReport,
  type SentReport,
} from "@scoutable/shared/lib/scouting-report-inbox";
import { useCopy, useLang, type Lang } from "@/lib/i18n";
import { REPORTS_COPY, type ReportsCopy } from "@/lib/i18n/messages/reports";
import { shortDate } from "@/lib/format-lang";
import { titleStyle } from "@/lib/fonts";
import { pressScale } from "@/lib/motion";
import { useLargeText } from "@/lib/a11y";
import { useThemeColors } from "@/lib/theme-context";
import { cn } from "@/lib/cn";
import { TeamCrest } from "@/components/TeamCrest";
import { Dot } from "@/components/ui/Row";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { CrestTile, FaceStack, upcomingGameWhen, useOpponentCrest, useReportFaces } from "./report-parts";

/**
 * One line per row: "Coach L · 5 av 16 sedda", "Coach L · I morgon 15:00",
 * "Coach L · 16 klipp" (unread), "Coach L · 23 nov".
 */
export function reportMeta(r: InboxReport, t: ReportsCopy, lang: Lang, now: number = Date.now()): string {
  const who = r.senderName ?? t.yourCoach;
  const { watched, total } = inboxProgress(r);
  const game = upcomingGameWhen(r.game?.at, t, lang, now);
  if (game) return `${who} · ${game}`;
  if (watched > 0 && watched < total) return `${who} · ${t.ofWatched(watched, total)}`;
  if (watched > 0 && watched >= total) return `${who} · ${t.allWatched(total)}`;
  if (!r.openedAt && total > 0) return `${who} · ${t.clips(total)}`;
  return `${who} · ${shortDate(r.sentAt, lang)}`;
}

/** A thin ink bar for how much is watched; nothing before the first clip. */
function ProgressBar({ watched, total }: { watched: number; total: number }) {
  const colors = useThemeColors();
  if (total <= 0 || watched <= 0) return null;
  const v = Math.min(1, watched / total);
  return (
    <View accessible={false} style={{ height: 3, borderRadius: 1.5, backgroundColor: colors.fill3, overflow: "hidden" }}>
      <View style={{ width: `${Math.max(4, v * 100)}%`, height: 3, borderRadius: 1.5, backgroundColor: colors.foreground }} />
    </View>
  );
}

function a11yLabel(r: InboxReport, t: ReportsCopy, meta: string): string {
  return [t.reportA11y(inboxReportName(r)), !r.openedAt ? t.newA11y : null, meta].filter(Boolean).join(". ");
}

/** A report on the Reports page: crest tile, name, one meta line, faces at the right. Rows only fill when pressed. */
export function ReportRow({ report, onOpen }: { report: InboxReport; onOpen: () => void }) {
  const t = useCopy(REPORTS_COPY);
  const lang = useLang();
  const meta = reportMeta(report, t, lang);
  const { watched, total } = inboxProgress(report);
  return (
    <ReportRowFrame
      id={report.id}
      name={inboxReportName(report)}
      opponent={report.opponent}
      meta={meta}
      isNew={!report.openedAt}
      a11yLabel={a11yLabel(report, t, meta)}
      progress={watched > 0 && watched < total ? { watched, total } : null}
      onOpen={onOpen}
    />
  );
}

/**
 * The coach's own report's line: when the game is (while it is to come),
 * else its clips, then how far it reached: "I morgon 15:00 · Sedd av 7 av 12",
 * "16 klipp · Inte skickad till spelarna".
 */
export function sentReportMeta(r: SentReport, t: ReportsCopy, lang: Lang, now: number = Date.now()): string {
  const lead = upcomingGameWhen(r.game?.at, t, lang, now) ?? (r.clips > 0 ? t.clips(r.clips) : shortDate(r.sharedAt, lang));
  const reach = sentReach(r);
  return `${lead} · ${reach ? t.seenBy(reach.seen, reach.total) : t.notSent}`;
}

/** One of the coach's own reports (By me): the same row, with who it reached instead of reading progress. */
export function SentReportRow({ report, onOpen }: { report: SentReport; onOpen: () => void }) {
  const t = useCopy(REPORTS_COPY);
  const lang = useLang();
  const name = inboxReportName(report);
  const meta = sentReportMeta(report, t, lang);
  return (
    <ReportRowFrame
      id={report.id}
      name={name}
      opponent={report.opponent}
      meta={meta}
      isNew={false}
      a11yLabel={`${t.reportA11y(name)}. ${meta}`}
      progress={null}
      onOpen={onOpen}
    />
  );
}

function ReportRowFrame({
  id,
  name,
  opponent,
  meta,
  isNew,
  a11yLabel: label,
  progress,
  onOpen,
}: {
  id: string;
  name: string;
  opponent: string | null;
  meta: string;
  isNew: boolean;
  a11yLabel: string;
  progress: { watched: number; total: number } | null;
  onOpen: () => void;
}) {
  const colors = useThemeColors();
  const large = useLargeText();
  const crest = useOpponentCrest(opponent ?? name);
  const faces = useReportFaces(id);
  return (
    <Tappable
      scaleTo={pressScale.row}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onOpen}
      className={({ pressed }) => cn("min-h-[84px] flex-row items-center gap-3.5 border-b border-separator px-4 py-3", pressed && "bg-fill-2")}
    >
      <CrestTile name={name} crest={crest} size={60} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={large ? 3 : 1} className="min-w-0 shrink" style={titleStyle(17)}>
            {name}
          </Text>
          {isNew ? <Dot color={colors.foreground} /> : null}
        </View>
        <Text variant="subheadline" nums numberOfLines={large ? 3 : 1} className="text-muted-foreground">
          {meta}
        </Text>
        {progress ? (
          <View className="mt-1" style={{ maxWidth: 160 }}>
            <ProgressBar watched={progress.watched} total={progress.total} />
          </View>
        ) : null}
      </View>
      {large ? null : <FaceStack faces={faces} size={30} />}
    </Tappable>
  );
}

/**
 * The card on top of the playlists feed: the report for what's next, on a
 * neutral surface (no shadow). The crest large, "Scoutingrapport" and the
 * game's time as plain small text, the team in the title face, the faces of
 * the players it is about, and the ink bar once the reader has started.
 */
export function FeaturedReportCard({ report, onOpen }: { report: InboxReport; onOpen: () => void }) {
  const t = useCopy(REPORTS_COPY);
  const lang = useLang();
  const colors = useThemeColors();
  const large = useLargeText();
  const name = inboxReportName(report);
  const crest = useOpponentCrest(report.opponent ?? name);
  const faces = useReportFaces(report.id);
  const game = upcomingGameWhen(report.game?.at, t, lang);
  const { watched, total } = inboxProgress(report);
  const who = report.senderName ?? t.yourCoach;
  const meta = [
    who,
    watched > 0 ? t.ofWatched(watched, total) : report.players > 0 ? t.players(report.players) : null,
    watched > 0 ? null : report.clips > 0 ? t.clips(report.clips) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const isNew = !report.openedAt;
  return (
    <Tappable
      scaleTo={pressScale.control}
      accessibilityRole="button"
      accessibilityLabel={[t.reportA11y(name), game ? t.gameA11y(game) : null, isNew ? t.newA11y : null, meta].filter(Boolean).join(". ")}
      onPress={onOpen}
      className={({ pressed }) => cn("mx-4 mb-3 gap-3 rounded-[16px] p-4", pressed ? "bg-fill-2" : "bg-fill-1")}
    >
      <View className="flex-row items-center gap-3.5">
        <TeamCrest team={{ name, logoUrl: crest }} size={56} />
        <View className="min-w-0 flex-1">
          <Text variant="footnote" nums numberOfLines={1} className="text-muted-foreground">
            {[t.scoutingReport, game].filter(Boolean).join(" · ")}
          </Text>
          <View className="flex-row items-center gap-2">
            <Text numberOfLines={large ? 3 : 2} className="min-w-0 shrink" style={titleStyle(22)}>
              {name}
            </Text>
            {isNew ? <Dot color={colors.foreground} /> : null}
          </View>
        </View>
      </View>
      <View className="flex-row items-center gap-3">
        <Text variant="subheadline" nums numberOfLines={large ? 3 : 1} className="min-w-0 flex-1 text-muted-foreground">
          {meta}
        </Text>
        <FaceStack faces={faces} size={30} />
      </View>
      {watched > 0 && watched < total ? <ProgressBar watched={watched} total={total} /> : null}
    </Tappable>
  );
}
