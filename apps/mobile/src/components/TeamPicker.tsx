import { useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, ScrollView, SectionList, StyleSheet, View } from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useAuth } from "@/lib/auth-context";
import { useMyTeam, useSpaceSuggestions, useTeamCatalog } from "@/lib/my-team";
import { trackEvent } from "@/lib/analytics";
import { useThemeColors } from "@/lib/theme-context";
import { useLargeText } from "@/lib/a11y";
import { selectionHaptic } from "@/lib/haptics";
import { useCopy } from "@/lib/i18n";
import { ONBOARDING_COPY } from "@/lib/i18n/messages/onboarding";
import { TeamCrest } from "@/components/TeamCrest";
import { FocusedStep, StepBar, StepTextAction, StepTitle, type StepBarProps } from "@/components/auth/FocusedStep";
import { Screen } from "@/components/shell/Screen";
import { BackButton } from "@/components/shell/BackButton";
import { SheetBackButton } from "@/components/shell/GlassButton";
import { SearchField } from "@/components/ui/SearchField";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { cn } from "@/lib/cn";
import {
  LEAGUE_DISPLAY_ORDER,
  groupTeams,
  searchTeams,
  spacesSharingAnswer,
  spacesWithoutChoice,
  teamRoleIn,
  teamSpaces,
} from "@scoutable/shared/lib/league-teams";
import { sortOrgsClubFirst } from "@scoutable/shared/lib/orgs";
import type { LeagueTeam } from "@scoutable/shared/types/league-team";

const GUTTER = 20;

function leagueRank(leagueId: string): number {
  const i = (LEAGUE_DISPLAY_ORDER as readonly string[]).indexOf(leagueId);
  return i === -1 ? LEAGUE_DISPLAY_ORDER.length : i;
}

type TeamSectionData = { key: string; title: string; showHeader: boolean; club: boolean; data: LeagueTeam[] };

/**
 * "Vilket lag spelar du i?": the once-per-space step (mode=step, opened by
 * the tabs layout, route /team) and Settings › Team's Change (mode=change,
 * route /profile/choose-team, a page inside the settings sheet so iOS
 * doesn't stack a second sheet on it; /team?mode=change still works as a
 * link). One answer per space; the boxes under the list copy it to the
 * user's other spaces. The web's TeamPicker: a large search, the leagues as
 * chips, rows led by the 38 pt crest, the chosen row outlined in ink (no
 * check, no tint), and the chosen team shown above the action at the foot.
 */
export function TeamPicker({ inSheet = false }: { inSheet?: boolean }) {
  const t = useCopy(ONBOARDING_COPY);
  const params = useLocalSearchParams<{ mode?: string; orgId?: string }>();
  const mode = params.mode === "change" ? "change" : "step";
  const { myOrgs, profile } = useAuth();
  const { choices, save } = useMyTeam();
  const { teams, failed, retry } = useTeamCatalog();
  const colors = useThemeColors();
  const largeText = useLargeText();

  const spaces = useMemo(() => sortOrgsClubFirst(teamSpaces(myOrgs)), [myOrgs]);
  const org = spaces.find((o) => o.orgId === params.orgId) ?? null;
  const suggestedIds = useSpaceSuggestions(org?.orgId ?? null, org?.isPersonal ?? true);

  // Fixed when the screen opens, so saving doesn't reshuffle the boxes.
  const [setup] = useState(() => {
    if (!org) return { others: [], checked: [] as string[], initialTeamId: null as string | null };
    if (mode === "step") {
      const others = spacesWithoutChoice(spaces, choices, org.orgId);
      return {
        others,
        checked: others.map((o) => o.orgId),
        // Joined a club after answering elsewhere: start from that team.
        initialTeamId: choices.find((c) => c.team)?.team?.id ?? null,
      };
    }
    return {
      others: spaces.filter((o) => o.orgId !== org.orgId),
      checked: spacesSharingAnswer(spaces, choices, org.orgId).filter((id) => id !== org.orgId),
      initialTeamId: choices.find((c) => c.orgId === org.orgId)?.team?.id ?? null,
    };
  });

  const [query, setQuery] = useState("");
  const [league, setLeague] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(setup.initialTeamId);
  const [checked, setChecked] = useState<Set<string>>(() => new Set(setup.checked));
  const [noteMode, setNoteMode] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const leagues = useMemo(() => {
    const byId = new Map<string, string>();
    for (const team of teams ?? []) byId.set(team.leagueId, team.leagueName);
    return [...byId.entries()]
      .sort((a, b) => leagueRank(a[0]) - leagueRank(b[0]) || a[1].localeCompare(b[1], "sv"))
      .map(([id, name]) => ({ id, name }));
  }, [teams]);

  const sections = useMemo<TeamSectionData[]>(() => {
    const inLeague = league ? (teams ?? []).filter((x) => x.leagueId === league) : (teams ?? []);
    return groupTeams(searchTeams(inLeague, query), suggestedIds).map((s) => ({
      key: s.kind === "club" ? "club" : s.leagueId,
      title: s.kind === "club" ? t.yourClub : s.leagueName,
      // The league is in the chip once one is picked; the club's own teams always say so.
      showHeader: s.kind === "club" || league === null,
      club: s.kind === "club",
      data: s.teams,
    }));
  }, [teams, query, league, suggestedIds, t]);

  function leave() {
    if (router.canGoBack()) router.back();
    else router.replace("/playlists");
  }

  if (!org) return <Redirect href={inSheet ? "/profile/team" : "/playlists"} />;

  const role = teamRoleIn(org, profile?.declaredRole) ?? "none";
  const surface = mode === "step" ? "step" : "profile";
  const canSave = noteMode ? note.trim().length > 0 : selectedId !== null;
  const selectedTeam = selectedId ? (teams?.find((x) => x.id === selectedId) ?? null) : null;
  const lead = mode === "step" ? t.teamSubtitleStep[role] : t.teamSubtitleChange;
  const subtitle = org.isPersonal ? lead : `${t.forSpace(org.orgName)} ${lead}`;

  async function handleSave() {
    if (!org || !canSave || saving) return;
    const ids = [org.orgId, ...setup.others.filter((o) => checked.has(o.orgId)).map((o) => o.orgId)];
    setSaving(true);
    try {
      if (noteMode) {
        await save(ids, { unlistedTeam: note.trim() });
        trackEvent("team_unlisted", { surface, spaces: ids.length });
        Alert.alert(t.unlistedThanks);
      } else {
        const team = teams?.find((x) => x.id === selectedId);
        await save(ids, { teamId: selectedId });
        trackEvent("team_selected", {
          surface,
          league_id: team?.leagueId ?? null,
          team_name: team?.name ?? null,
          suggested: selectedId !== null && suggestedIds.has(selectedId),
          spaces: ids.length,
          includes_personal: [org, ...setup.others].some((o) => o.isPersonal && ids.includes(o.orgId)),
        });
      }
      leave();
    } catch (e) {
      console.error("[team] save failed:", e);
      Alert.alert(t.saveFailed, t.saveFailedBody);
    } finally {
      setSaving(false);
    }
  }

  async function handleSkip() {
    if (!org) return;
    setSaving(true);
    try {
      await save([org.orgId], {});
      trackEvent("team_step_skipped");
    } catch (e) {
      console.error("[team] skip failed:", e); // it comes back next launch
    } finally {
      setSaving(false);
      leave();
    }
  }

  function toggle(orgId: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(orgId)) next.delete(orgId);
      else next.add(orgId);
      return next;
    });
  }

  const titleBlock = (
    <View style={{ paddingHorizontal: GUTTER }}>
      <StepTitle title={t.teamTitle[role]} subtitle={subtitle} />
    </View>
  );

  const chip = (key: string, label: string, on: boolean, onPress: () => void) => (
    <Tappable
      key={key}
      scaleTo={0.97}
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      className={({ pressed }) =>
        cn("h-8 justify-center rounded-full px-3.5", on ? "bg-foreground" : pressed ? "bg-fill-2" : "bg-fill-1")
      }
    >
      <Text variant="subheadline" className={cn("font-medium", on ? "text-background" : "text-foreground")} numberOfLines={1}>
        {label}
      </Text>
    </Tappable>
  );

  const listHeader = (
    <View>
      {titleBlock}
      <View style={{ paddingHorizontal: GUTTER }}>
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder={t.searchPlaceholder}
          accessibilityLabel={t.searchPlaceholder}
          className="min-h-11 rounded-[12px]"
        />
      </View>
      {leagues.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="tablist"
          accessibilityLabel={t.leaguesLabel}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: GUTTER, gap: 8, paddingTop: 12 }}
        >
          {chip("all", t.allLeagues, league === null, () => setLeague(null))}
          {leagues.map((l) => chip(l.id, l.name, league === l.id, () => setLeague(l.id)))}
        </ScrollView>
      ) : null}
    </View>
  );

  const renderTeam = ({ item, section }: { item: LeagueTeam; section: TeamSectionData }) => {
    const selected = item.id === selectedId;
    // The league is in the section's header (or the chip); here only the club, when it differs.
    const meta = section.club ? item.leagueName : item.clubName && item.clubName !== item.name ? item.clubName : null;
    return (
      <Tappable
        scaleTo={1}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={[item.name, item.leagueName, item.clubName !== item.name ? item.clubName : null].filter(Boolean).join(", ")}
        onPress={() => {
          if (!selected) selectionHaptic();
          setSelectedId(item.id);
        }}
        className={({ pressed }) => cn("mx-2 min-h-[60px] flex-row items-center gap-3.5 rounded-[12px] px-3 py-2", pressed && !selected && "bg-fill-2")}
      >
        <TeamCrest team={item} size={38} />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={largeText ? 3 : 1} className="font-semibold" style={{ fontSize: 16 }}>
            {item.name}
          </Text>
          {meta ? (
            <Text variant="callout" numberOfLines={1} className="text-muted-foreground">
              {meta}
            </Text>
          ) : null}
        </View>
        {/* The chosen team is outlined in ink, as Airbnb marks a choice; no tint, no check. */}
        {selected ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 12, borderWidth: 2, borderColor: colors.foreground }]} />
        ) : null}
      </Tappable>
    );
  };

  const alsoUse =
    !noteMode && setup.others.length > 0 ? (
      <View
        className="mt-6"
        style={{ marginHorizontal: GUTTER, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }}
      >
        {setup.others.map((o) => {
          const on = checked.has(o.orgId);
          return (
            <Tappable
              key={o.orgId}
              scaleTo={1}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => toggle(o.orgId)}
              className="min-h-12 flex-row items-center gap-3 py-2"
              style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.separator }}
            >
              <Text className="flex-1" style={{ fontSize: 15 }}>
                {t.alsoUse(o.isPersonal ? t.personalSpace : o.orgName)}
              </Text>
              <Icon name={on ? "checkboxOn" : "checkboxOff"} size={22} color={on ? colors.foreground : colors.mutedForeground} />
            </Tappable>
          );
        })}
      </View>
    ) : null;

  let content: ReactNode;
  if (noteMode) {
    content = (
      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        {titleBlock}
        <View className="gap-2" style={{ paddingHorizontal: GUTTER }}>
          <TextField
            label={t.unlistedLabel}
            value={note}
            onChangeText={setNote}
            maxLength={120}
            autoFocus
            placeholder={t.unlistedPlaceholder}
            returnKeyType="send"
            onSubmitEditing={handleSave}
          />
          <Text variant="callout" className="text-muted-foreground">
            {t.unlistedHelp}
          </Text>
        </View>
      </ScrollView>
    );
  } else if (failed) {
    content = (
      <View className="flex-1">
        {titleBlock}
        <View className="items-center gap-3 py-10">
          <Text variant="callout" className="text-muted-foreground">
            {t.loadFailed}
          </Text>
          <Button variant="secondary" size="sm" onPress={retry}>
            {t.tryAgain}
          </Button>
        </View>
      </View>
    );
  } else if (teams === null) {
    content = (
      <View className="flex-1">
        {titleBlock}
        <ActivityIndicator className="py-10" color={colors.mutedForeground} />
      </View>
    );
  } else {
    content = (
      <SectionList
        className="flex-1"
        contentContainerStyle={{ paddingBottom: 24 }}
        sections={sections}
        keyExtractor={(x) => x.id}
        renderItem={renderTeam}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={listHeader}
        renderSectionHeader={({ section }) =>
          section.showHeader ? (
            <Text
              variant="subheadline"
              accessibilityRole="header"
              className="font-semibold text-muted-foreground"
              style={{ paddingHorizontal: GUTTER, paddingTop: 18, paddingBottom: 6 }}
            >
              {section.title}
            </Text>
          ) : (
            <View style={{ height: 10 }} />
          )
        }
        ListEmptyComponent={
          <Text variant="callout" className="px-6 py-10 text-center text-muted-foreground">
            {t.noMatch(query.trim())}
          </Text>
        }
        ListFooterComponent={alsoUse}
      />
    );
  }

  const chosen =
    !noteMode && selectedTeam ? (
      <View className="flex-row items-center gap-3">
        <TeamCrest team={selectedTeam} size={32} />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="font-semibold" style={{ fontSize: 15 }}>
            {selectedTeam.name}
          </Text>
          <Text variant="callout" numberOfLines={1} className="text-muted-foreground">
            {selectedTeam.leagueName}
          </Text>
        </View>
      </View>
    ) : null;

  const bar: StepBarProps = {
    above: chosen,
    // Outside the note the bar's back button (or, on the step, Hoppa över) is the way out: never Back, Cancel and Save together.
    onBack: noteMode ? () => setNoteMode(false) : undefined,
    backLabel: t.back,
    action: (
      <Button size="xl" onPress={handleSave} disabled={!canSave} loading={saving}>
        {noteMode ? t.send : mode === "step" ? t.continue : t.save}
      </Button>
    ),
    secondary: noteMode ? undefined : (
      <>
        <StepTextAction label={t.notListed} onPress={() => setNoteMode(true)} />
        {mode === "step" && !inSheet ? <StepTextAction label={t.skip} onPress={handleSkip} disabled={saving} /> : null}
      </>
    ),
  };

  // The step at launch is the whole screen, answered or skipped, not backed out of.
  if (mode === "step" && !inSheet) {
    return (
      <FocusedStep scroll={false} {...bar}>
        {content}
      </FocusedStep>
    );
  }

  return (
    <Screen
      title={mode === "step" ? t.stepBar : t.changeBar}
      sheet={inSheet}
      leading={inSheet ? <SheetBackButton /> : <BackButton label={t.settings} onPress={leave} />}
      scroll={false}
    >
      <View className="flex-1">
        {content}
        <StepBar {...bar} />
      </View>
    </Screen>
  );
}
