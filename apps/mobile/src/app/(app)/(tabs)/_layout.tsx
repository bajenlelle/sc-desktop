import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { Tabs } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feedCounts } from "@scoutable/shared/lib/playlist-feed";
import { useAuth } from "@/lib/auth-context";
import { usePlaylists } from "@/lib/playlists-store";
import { useReports } from "@/lib/reports-store";
import { unreadReportCount } from "@scoutable/shared/lib/scouting-report-inbox";
import { syncAppBadge } from "@/lib/notifications";
import { offerTeamStepOnce, useMyTeam } from "@/lib/my-team";
import { trackEvent } from "@/lib/analytics";
import { needsTeamStep, teamRoleIn } from "@scoutable/shared/lib/league-teams";
import { useThemeColors } from "@/lib/theme-context";
import { useCopy } from "@/lib/i18n";
import { NAV_COPY } from "@/lib/i18n/messages/nav";
import { TabBar, type TabItem } from "@/components/shell/TabBar";
import { TAB_BAR_ROW, TabBarSpace } from "@/components/shell/tab-bar-space";

/**
 * The app's root destinations on a tab bar (since 2026-12-09; the sidebar
 * before it): players get Playlists, Reports and Me, coaches Shared by me,
 * Shared with me and Reports (always: their own reports and the ones they
 * got). With three destinations a tab bar is one tap and always in sight (Apple's HIG; Linear and Strava). The routes are the
 * ones they always were (playlists, reports, highlights = Me), each its own
 * stack, so every path, deep link and notification target is unchanged. The
 * watch screen, /team and the settings sheet (/profile) live OUTSIDE this
 * group, so they cover the bar.
 *
 * Whether Me shows is decided once, when the first profile has settled, and
 * then kept: a later reload (a staff club switch reloads the profile) never
 * changes the bar under the user's finger.
 */
export default function TabsLayout() {
  const { isPlayerOnly, activeOrg, activeOrgRole, profile, profileLoading } = useAuth();
  const { choices, loaded: teamsLoaded } = useMyTeam();
  const { feedItems, loading } = usePlaylists();
  const { reports, loading: reportsLoading } = useReports();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const t = useCopy(NAV_COPY);

  const [playerOnlyLatch, setPlayerOnlyLatch] = useState<boolean | null>(null);
  useEffect(() => {
    if (playerOnlyLatch === null && !profileLoading && profile) setPlayerOnlyLatch(isPlayerOnly);
  }, [playerOnlyLatch, profileLoading, profile, isPlayerOnly]);

  // Fully-unwatched playlists: same semantics as the feed's "New" filter
  // (both derive from the store's shared feedItems).
  const newCount = useMemo(() => feedCounts(feedItems).new, [feedItems]);

  const unreadReports = useMemo(() => unreadReportCount(reports), [reports]);

  // App-icon badge mirrors the sidebar's counts (new playlists and unread
  // reports). The loading guards stop the initial fetches from flashing the
  // icon count to 0.
  useEffect(() => {
    if (!loading && !reportsLoading) syncAppBadge(newCount + unreadReports);
  }, [newCount, unreadReports, loading, reportsLoading]);

  // "Which team do you play for?" once per club space: shown over the tabs
  // until answered (skip counts), at most once per launch. Only while the
  // tabs are on screen: a notification or link that opens a playlist from
  // another club switches to that club, and the question waits until the
  // player comes back rather than covering the playlist they tapped.
  const declaredRole = profile?.declaredRole;
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused || !activeOrg || activeOrg.isNtOrg || !teamsLoaded) return;
    if (!needsTeamStep(choices, activeOrg.orgId) || !offerTeamStepOnce(activeOrg.orgId)) return;
    trackEvent("team_step_shown", { role: teamRoleIn(activeOrg, declaredRole) });
    router.push({ pathname: "/team", params: { mode: "step", orgId: activeOrg.orgId } });
  }, [focused, activeOrg, teamsLoaded, choices, declaredRole]);

  if (playerOnlyLatch === null) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.mutedForeground} />
      </View>
    );
  }

  const isCoachOrAdmin = activeOrgRole === "coach" || activeOrgRole === "admin";
  const reportsItem: TabItem = {
    key: "reports",
    label: t.reports,
    icon: "basketball",
    pathname: "/reports",
    dot: unreadReports > 0,
    accessibilityLabel: unreadReports > 0 ? t.newCount(t.reports, unreadReports) : t.reports,
  };
  const items: TabItem[] = isCoachOrAdmin
    ? [
        { key: "by-me", label: t.sharedByMe, icon: "send", pathname: "/playlists", view: "by-me" },
        {
          key: "with-me",
          label: t.sharedWithMe,
          icon: "inbox",
          pathname: "/playlists",
          view: "with-me",
          dot: newCount > 0,
          accessibilityLabel: newCount > 0 ? t.newCount(t.sharedWithMe, newCount) : t.sharedWithMe,
        },
        // Always: their own reports (By me) live here too, not only those they got.
        reportsItem,
      ]
    : [
        {
          key: "playlists",
          label: t.playlists,
          icon: "playlists",
          pathname: "/playlists",
          dot: newCount > 0,
          accessibilityLabel: newCount > 0 ? t.newCount(t.playlists, newCount) : t.playlists,
        },
        reportsItem,
        ...(playerOnlyLatch ? [{ key: "me", label: t.me, icon: "person", pathname: "/highlights" } as TabItem] : []),
      ];

  return (
    <TabBarSpace.Provider value={TAB_BAR_ROW + Math.max(insets.bottom, 8)}>
      <Tabs
        tabBar={() => <TabBar items={items} />}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: colors.background },
          animation: "fade",
        }}
      >
        <Tabs.Screen name="playlists" />
        <Tabs.Screen name="reports" />
        <Tabs.Screen name="highlights" />
      </Tabs>
    </TabBarSpace.Provider>
  );
}
