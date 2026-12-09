/**
 * A scouting report in a list: a card on the Scouting reports page, and the
 * same card on top of My playlists. Both say the same things: the team it
 * scouts, on a cover in that team's colour; when the game is, while it's
 * still to come; who sent it and how far the reader has watched; and a dot
 * while it's unread. The feed's card is there only until the game is played
 * and the report read (featuredReport).
 */
import { View } from "react-native";
import { inboxProgress, inboxReportName, reportGameLabel, type InboxReport } from "@scoutable/shared/lib/scouting-report-inbox";
import { teamTint } from "@scoutable/shared/lib/watch-queue";
import { relativeTime } from "@/lib/format";
import { pressScale } from "@/lib/motion";
import { useLargeText } from "@/lib/a11y";
import { useThemeColors } from "@/lib/theme-context";
import { CoverArt } from "@/components/feed/CoverArt";
import { ProgressRing } from "@/components/watch/ProgressRing";
import { Icon } from "@/components/ui/Icon";
import { Dot } from "@/components/ui/Row";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";

function clipsLabel(n: number): string {
  return `${n} clip${n === 1 ? "" : "s"}`;
}

/** "Coach L · 6 of 16 watched", "New · Coach L · 16 clips", "Coach L · 16 clips · 2d ago". */
export function reportMeta(r: InboxReport): string {
  const who = r.senderName ?? "Your coach";
  const { watched, total } = inboxProgress(r);
  if (watched > 0 && watched < total) return `${who} · ${watched} of ${total} watched`;
  if (watched > 0 && watched >= total) return `${who} · All ${total} watched`;
  return [!r.openedAt ? "New" : null, who, total > 0 ? clipsLabel(total) : null, r.openedAt ? relativeTime(r.sentAt) : null]
    .filter(Boolean)
    .join(" · ");
}

/** "Game · Tomorrow, 15:00" while the game is still to come; nothing after it. */
function upcomingGame(r: InboxReport, now = Date.now()): string | null {
  if (!r.game) return null;
  const t = Date.parse(r.game.at);
  if (Number.isNaN(t) || t < now - 3 * 60 * 60 * 1000) return null;
  return reportGameLabel(r.game.at, now);
}

/**
 * A report as a card, in its team's colour (teamTint, the colour the report
 * itself wears): the team in the watch screen's condensed type on the
 * cover, the game's time while it's still to come, then the ring and who
 * sent it. On the Scouting reports page, and (featured) on top of My
 * playlists, where it says "Scouting report" above the team.
 */
function ReportCard({ report, onOpen, featured }: { report: InboxReport; onOpen: () => void; featured?: boolean }) {
  const colors = useThemeColors();
  const large = useLargeText();
  const game = upcomingGame(report);
  const name = inboxReportName(report);
  const meta = featured
    ? [
        report.senderName ?? "Your coach",
        report.players > 0 ? `${report.players} player${report.players === 1 ? "" : "s"}` : null,
        report.clips > 0 ? clipsLabel(report.clips) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : reportMeta(report);
  const { watched, total } = inboxProgress(report);
  const isNew = !report.openedAt;
  return (
    <Tappable
      scaleTo={pressScale.control}
      accessibilityRole="button"
      accessibilityLabel={[`Scouting report: ${name}`, game ? `game ${game}` : null, isNew ? "new" : null, meta].filter(Boolean).join(". ")}
      onPress={onOpen}
      className="mx-4 mb-3 overflow-hidden rounded-[16px] bg-card"
    >
      <View>
        <CoverArt tint={teamTint(name)} label={name} labelSize={featured ? 32 : 30} radius={0} style={{ height: featured ? 120 : 104 }} />
        <View style={{ position: "absolute", left: 12, top: 10, right: 12, flexDirection: "row", alignItems: "center", gap: 6 }}>
          {featured ? (
            <View style={chip}>
              <Icon name="basketball" size={12} color="#fff" />
              <Text variant="caption" maxFontSizeMultiplier={1.3} style={{ color: "#fff" }}>
                Scouting report
              </Text>
            </View>
          ) : null}
          {game ? (
            <View style={chip}>
              <Text variant="caption" nums maxFontSizeMultiplier={1.3} style={{ color: "#fff" }}>
                {game}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      <View className="flex-row items-center gap-3 px-3.5 py-3">
        {total > 0 && watched >= total ? (
          <Icon name="checkCircle" size={22} color={colors.mutedForeground} />
        ) : (
          <ProgressRing value={total > 0 ? watched / total : 0} size={22} />
        )}
        <Text variant="subheadline" nums numberOfLines={large ? 3 : 1} className="min-w-0 flex-1 text-muted-foreground">
          {featured && watched > 0 ? `${meta} · ${watched} of ${total} watched` : meta}
        </Text>
        {isNew ? <Dot color={colors.foreground} /> : null}
      </View>
    </Tappable>
  );
}

const chip = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  gap: 4,
  paddingHorizontal: 8,
  paddingVertical: 3,
  borderRadius: 999,
  backgroundColor: "rgba(0,0,0,0.32)",
};

export function ReportRow({ report, onOpen }: { report: InboxReport; onOpen: () => void }) {
  return <ReportCard report={report} onOpen={onOpen} />;
}

/** The card on top of My playlists: the report for what's next. */
export function FeaturedReportCard({ report, onOpen }: { report: InboxReport; onOpen: () => void }) {
  return <ReportCard report={report} onOpen={onOpen} featured />;
}
