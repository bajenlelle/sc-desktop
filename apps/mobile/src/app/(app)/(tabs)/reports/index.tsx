import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { router } from "expo-router";
import { groupInbox } from "@scoutable/shared/lib/scouting-report-inbox";
import { useReports } from "@/lib/reports-store";
import { useThemeColors } from "@/lib/theme-context";
import { useCopy } from "@/lib/i18n";
import { REPORTS_COPY } from "@/lib/i18n/messages/reports";
import { Screen } from "@/components/shell/Screen";
import { EmptyState } from "@/components/ui/EmptyState";
import { SectionHead } from "@/components/me/SeasonParts";
import { ReportRow } from "@/components/report/ReportRow";

/**
 * Scouting reports: what the coach sent about the teams ahead. Upcoming
 * leads, the next game first; Earlier keeps the ones already played until
 * they expire, so a player can look back over the season. Each report is a
 * row on the page between hairlines, its picture the scouted team's crest
 * and the faces of the players it is about (ReportRow).
 */
export default function ReportsScreen() {
  const t = useCopy(REPORTS_COPY);
  const { loading, reports, refresh } = useReports();
  const colors = useThemeColors();
  const [refreshing, setRefreshing] = useState(false);
  const groups = useMemo(() => {
    const { upcoming, earlier } = groupInbox(reports);
    return [
      { key: "upcoming", title: t.upcoming, rows: upcoming },
      { key: "earlier", title: t.earlier, rows: earlier },
    ].filter((g) => g.rows.length > 0);
  }, [reports, t]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  return (
    <Screen title={t.title} menu refreshing={refreshing} onRefresh={onRefresh} contentClassName="pt-1">
      {loading ? (
        <View className="items-center justify-center py-20">
          <ActivityIndicator color={colors.mutedForeground} />
        </View>
      ) : reports.length === 0 ? (
        <EmptyState icon="basketball" title={t.emptyTitle} body={t.emptyBody} />
      ) : (
        groups.map((g, i) => (
          <View key={g.key} className={i === 0 ? "pt-2" : "pt-6"}>
            <SectionHead title={g.title} />
            <View className="border-t border-separator">
              {g.rows.map((r) => (
                <ReportRow key={r.id} report={r} onOpen={() => router.push(`/reports/${r.id}`)} />
              ))}
            </View>
          </View>
        ))
      )}
    </Screen>
  );
}
