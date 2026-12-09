import { useEffect, useState } from "react";
import { View, useWindowDimensions } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { router } from "expo-router";
import { behindRecipients, type DashboardRow, type RecipientRow } from "@scoutable/shared/lib/shared-by-me";
import { useThemeColors } from "@/lib/theme-context";
import { selectionHaptic } from "@/lib/haptics";
import { pressScale } from "@/lib/motion";
import { useCopy, useLang } from "@/lib/i18n";
import { COACH_COPY, agoPhrase } from "@/lib/i18n/messages/coach";
import { PersonRing, isFinished } from "@/components/coach/Faces";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { TextButton } from "@/components/ui/Row";
import { Sheet } from "@/components/ui/Sheet";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { cn } from "@/lib/cn";

const CELL_MIN = 84;

/**
 * A shared playlist opened from Shared by me (the web's recipients panel):
 * where it went, one ink button to remind everyone behind, then everyone it
 * reached as faces with their progress round them, the ones behind first.
 * Tapping someone who isn't done opens a strip under their row with how far
 * they got, when they were last active and "Påminn Malik". At the foot,
 * Watch as a player. A sheet, so the list behind stays as it was.
 */
export function RecipientsSheet({
  row,
  visible,
  onClose,
  remindState,
  onRemind,
  onRemindPlaylist,
  remindingPlaylist,
  remindBusy,
}: {
  row: DashboardRow | null;
  visible: boolean;
  onClose: () => void;
  remindState: Map<string, "sending" | "sent">;
  onRemind: (r: RecipientRow) => void;
  /** Reminds everyone behind on this playlist. */
  onRemindPlaylist: () => void;
  remindingPlaylist: boolean;
  remindBusy: boolean;
}) {
  const colors = useThemeColors();
  const t = useCopy(COACH_COPY);
  const lang = useLang();
  const { width } = useWindowDimensions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    if (visible) setSelectedId(null);
  }, [visible, row?.playlist.id]);
  if (!row) return null;

  const total = row.recipients.length;
  const behind = behindRecipients(row);
  const reach = [...row.teamNames, row.directCount > 0 ? t.membersN(row.directCount) : null].filter(Boolean).join(", ") || t.noRecipients;
  const ago = agoPhrase(row.newestSharedAt, lang);
  const meta = [reach, ago ? t.sharedAgo(ago) : null, t.clipsN(row.playableCount)].filter(Boolean).join(" · ");
  // Least progress first, then by name (buildDashboardRows' order, kept explicit).
  const ordered = [...row.recipients].sort((a, b) => a.watched - b.watched || a.name.localeCompare(b.name, "sv"));
  const cols = Math.max(4, Math.min(6, Math.floor((width - 32) / CELL_MIN)));
  const cellW = (width - 32) / cols;
  const lines: RecipientRow[][] = [];
  for (let i = 0; i < ordered.length; i += cols) lines.push(ordered.slice(i, i + cols));
  const ground = colors.popover;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={row.playlist.name}
      trailing={<TextButton label={t.done} size="body" onPress={onClose} />}
    >
      <View className="px-4 pb-4">
        <Text variant="subheadline" nums className="text-muted-foreground">
          {meta}
        </Text>
        {total > 0 ? (
          <Text variant="subheadline" nums className="mt-0.5 font-semibold">
            {t.finishedOf(row.completedCount, total)}
          </Text>
        ) : null}
        {behind.length > 0 ? (
          <Button
            size="xl"
            className="mt-4"
            loading={remindingPlaylist}
            disabled={remindBusy && !remindingPlaylist}
            icon={<Icon name="send" size={17} color={colors.background} />}
            onPress={onRemindPlaylist}
          >
            {t.remindTitle(behind.length)}
          </Button>
        ) : null}
      </View>

      {total === 0 ? (
        <Text variant="subheadline" className="px-4 pb-3 text-muted-foreground">
          {t.noRecipientsYet}
        </Text>
      ) : (
        <View className="px-4 pb-2">
          {lines.map((line, li) => {
            const picked = line.find((r) => r.userId === selectedId) ?? null;
            return (
              <View key={li}>
                <View className="flex-row">
                  {line.map((r) => {
                    const done = isFinished(r, row.playableCount);
                    const first = r.name.split(/\s+/)[0] || r.name;
                    const state = remindState.get(`${row.playlist.id}:${r.userId}`);
                    const progress = t.watchedOfClips(r.watched, row.playableCount);
                    const face = (pressed: boolean) => (
                      <View
                        className={cn("items-center gap-1 rounded-[12px] py-2", (pressed || selectedId === r.userId) && "bg-fill-2")}
                        style={{ width: cellW }}
                      >
                        <PersonRing r={r} playable={row.playableCount} ground={ground} />
                        <Text variant="footnote" numberOfLines={1} maxFontSizeMultiplier={1.3} className="mt-0.5 max-w-full px-1 font-medium">
                          {first}
                        </Text>
                        <Text variant="caption" nums numberOfLines={1} maxFontSizeMultiplier={1.3} className="text-muted-foreground">
                          {state === "sent" ? t.reminded : `${r.watched}/${row.playableCount}`}
                        </Text>
                      </View>
                    );
                    if (done) {
                      return (
                        <View key={r.userId} accessible accessibilityLabel={`${r.name}, ${t.statusDone}`}>
                          {face(false)}
                        </View>
                      );
                    }
                    return (
                      <Tappable
                        key={r.userId}
                        scaleTo={pressScale.control}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: selectedId === r.userId }}
                        accessibilityLabel={`${r.name}, ${progress}`}
                        onPress={() => {
                          selectionHaptic();
                          setSelectedId(selectedId === r.userId ? null : r.userId);
                        }}
                        style={{ width: cellW }}
                      >
                        {({ pressed }) => face(pressed)}
                      </Tappable>
                    );
                  })}
                </View>
                {picked ? (
                  <PersonStrip
                    key={picked.userId}
                    r={picked}
                    playable={row.playableCount}
                    state={remindState.get(`${row.playlist.id}:${picked.userId}`)}
                    onRemind={() => onRemind(picked)}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      <View className="flex-row justify-center px-4 pt-3">
        <TextButton
          label={t.watchAsPlayer}
          accessibilityLabel={t.watchAsPlayerA11y(row.playlist.name)}
          onPress={() => {
            onClose();
            router.push(`/playlists/${row.playlist.id}`);
          }}
        />
      </View>
    </Sheet>
  );
}

/** Someone behind, picked in the grid: how far they got, when they were last here, and Remind. */
function PersonStrip({
  r,
  playable,
  state,
  onRemind,
}: {
  r: RecipientRow;
  playable: number;
  state: "sending" | "sent" | undefined;
  onRemind: () => void;
}) {
  const colors = useThemeColors();
  const t = useCopy(COACH_COPY);
  const lang = useLang();
  const active = agoPhrase(r.lastActivity, lang);
  const first = r.name.split(/\s+/)[0] || r.name;
  return (
    <Animated.View entering={FadeIn.duration(160)} style={{ marginVertical: 6, padding: 12, borderRadius: 12, backgroundColor: colors.fill1, gap: 10 }}>
      <View>
        <Text variant="subheadline" numberOfLines={1} className="font-semibold">
          {r.name}
        </Text>
        <Text variant="footnote" nums className="text-muted-foreground">
          {[t.watchedOfClips(r.watched, playable), active ? t.lastActive(active) : t.noActivity].join(" · ")}
        </Text>
      </View>
      {state === "sent" ? (
        <View className="min-h-10 flex-row items-center gap-1.5">
          <Icon name="check" size={16} strokeWidth={2.25} color={colors.foreground} />
          <Text variant="subheadline" className="font-medium">
            {t.reminded}
          </Text>
        </View>
      ) : (
        <Button
          size="sm"
          className="self-start"
          loading={state === "sending"}
          icon={<Icon name="send" size={15} color={colors.background} />}
          onPress={onRemind}
        >
          {t.remindPerson(first)}
        </Button>
      )}
    </Animated.View>
  );
}
