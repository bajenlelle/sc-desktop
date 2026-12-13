import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { router } from "expo-router";
import { groupInbox, groupSent, unreadReportCount } from "@scoutable/shared/lib/scouting-report-inbox";
import { useAuth } from "@/lib/auth-context";
import { setReportView, useReportView, type CoachView } from "@/lib/coach-view";
import { useReports } from "@/lib/reports-store";
import { useThemeColors } from "@/lib/theme-context";
import { useCopy } from "@/lib/i18n";
import { REPORTS_COPY } from "@/lib/i18n/messages/reports";
import { Screen } from "@/components/shell/Screen";
import { EmptyState } from "@/components/ui/EmptyState";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { SectionHead } from "@/components/me/SeasonParts";
import { ReportRow, SentReportRow } from "@/components/report/ReportRow";

/**
 * Scouting reports: what the coach sent about the teams ahead. Upcoming
 * leads, the next game first; Earlier keeps the ones already played until
 * they expire, so a player can look back over the season. Each report is a
 * row on the page between hairlines, its picture the scouted team's crest
 * and the faces of the players it is about (ReportRow).
 *
 * A club's coaches see their own live reports here too (By me, with who each
 * reached), as Shared by me does for playlists. With both their own and some
 * they got, a switch picks By me or With me; with one kind, that list alone.
 */
export default function ReportsScreen() {
  const t = useCopy(REPORTS_COPY);
  const { activeOrgRole } = useAuth();
  const isStaff = activeOrgRole === "coach" || activeOrgRole === "admin";
  const { loading, reports, sent, refresh } = useReports();
  const colors = useThemeColors();
  const [refreshing, setRefreshing] = useState(false);
  const picked = useReportView();
  const unread = useMemo(() => unreadReportCount(reports), [reports]);

  const hasMine = isStaff && sent.length > 0;
  const hasGot = reports.length > 0;
  const both = hasMine && hasGot;
  // Until the coach picks: With me while something they got is unread, else By me.
  const view: CoachView = both ? (picked ?? (unread > 0 ? "with-me" : "by-me")) : hasMine ? "by-me" : "with-me";

  const inbox = useMemo(() => {
    const { upcoming, earlier } = groupInbox(reports);
    return [
      { key: "upcoming", title: t.upcoming, rows: upcoming },
      { key: "earlier", title: t.earlier, rows: earlier },
    ].filter((g) => g.rows.length > 0);
  }, [reports, t]);
  const mine = useMemo(() => {
    const { upcoming, earlier } = groupSent(sent);
    return [
      { key: "upcoming", title: t.upcoming, rows: upcoming },
      { key: "earlier", title: t.earlier, rows: earlier },
    ].filter((g) => g.rows.length > 0);
  }, [sent, t]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  const open = (id: string) => router.push(`/reports/${id}`);

  return (
    <Screen title={t.title} menu refreshing={refreshing} onRefresh={onRefresh} contentClassName="pt-1">
      {loading ? (
        <View className="items-center justify-center py-20">
          <ActivityIndicator color={colors.mutedForeground} />
        </View>
      ) : !hasMine && !hasGot ? (
        <EmptyState icon="basketball" title={t.emptyTitle} body={isStaff ? t.staffEmptyBody : t.emptyBody} />
      ) : (
        <>
          {both ? (
            <View className="px-4 pb-1 pt-2">
              <SegmentedControl<CoachView>
                fullWidth
                size="md"
                accessibilityLabel={t.whichReports}
                value={view}
                onValueChange={setReportView}
                segments={[
                  { value: "by-me", label: t.byMe },
                  { value: "with-me", label: t.withMe, accessibilityLabel: unread > 0 ? t.withMeNew(unread) : t.withMe },
                ]}
              />
            </View>
          ) : null}
          {view === "by-me"
            ? mine.map((g, i) => (
                <View key={`mine-${g.key}`} className={i === 0 ? "pt-2" : "pt-6"}>
                  <SectionHead title={g.title} />
                  <View className="border-t border-separator">
                    {g.rows.map((r) => (
                      <SentReportRow key={r.id} report={r} onOpen={() => open(r.id)} />
                    ))}
                  </View>
                </View>
              ))
            : inbox.map((g, i) => (
                <View key={`got-${g.key}`} className={i === 0 ? "pt-2" : "pt-6"}>
                  <SectionHead title={g.title} />
                  <View className="border-t border-separator">
                    {g.rows.map((r) => (
                      <ReportRow key={r.id} report={r} onOpen={() => open(r.id)} />
                    ))}
                  </View>
                </View>
              ))}
        </>
      )}
    </Screen>
  );
}
