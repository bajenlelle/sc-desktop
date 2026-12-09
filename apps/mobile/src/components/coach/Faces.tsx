/**
 * The people a shared playlist reached, as faces (the web's DoneFaces and
 * PersonRing in components/playlist/SharedByMe.tsx): an overlapping row of
 * those who have watched it all, and one person with their progress drawn
 * round them. Decorative: the words beside them say it too.
 */
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import type { RecipientRow } from "@scoutable/shared/lib/shared-by-me";
import { useThemeColors } from "@/lib/theme-context";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/ui/Icon";
import { Text } from "@/components/ui/Text";

/** The playlist's picture: the first clip a recipient can play. */
export function firstClipUrl(items: { type: string; r2Url?: string | null }[]): string | null {
  for (const item of items) if (item.type === "clip" && item.r2Url) return item.r2Url;
  return null;
}

export function isFinished(r: RecipientRow, playable: number): boolean {
  return playable > 0 && r.watched >= playable;
}

/** Faces of those who have watched it all, overlapping, with "+n" past `max`. */
export function DoneFaces({
  recipients,
  playable,
  size = 22,
  max = 5,
  ground,
}: {
  recipients: RecipientRow[];
  playable: number;
  size?: number;
  max?: number;
  /** The colour behind, for the gap ring between faces. */
  ground?: string;
}) {
  const colors = useThemeColors();
  const done = recipients.filter((r) => isFinished(r, playable));
  if (done.length === 0) return null;
  const shown = done.slice(0, max);
  const gap = ground ?? colors.background;
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" className="flex-row items-center">
      <View className="flex-row">
        {shown.map((r, i) => (
          <View
            key={r.userId}
            style={{ marginLeft: i === 0 ? 0 : -Math.round(size * 0.28), borderRadius: (size + 4) / 2, borderWidth: 2, borderColor: gap }}
          >
            <Avatar name={r.name} url={r.avatarUrl} size={size} />
          </View>
        ))}
      </View>
      {done.length > shown.length ? (
        <Text variant="caption" nums maxFontSizeMultiplier={1.3} className="ml-1.5 text-muted-foreground">
          {`+${done.length - shown.length}`}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * One recipient: their face with their progress round it. A full ink ring
 * and a check when they've watched it all, part of a ring when they've
 * started, a faint ring (and a faded face) when they haven't.
 */
export function PersonRing({ r, playable, size = 56, ground }: { r: RecipientRow; playable: number; size?: number; ground?: string }) {
  const colors = useThemeColors();
  const stroke = 3;
  const radius = (size - stroke) / 2;
  const c = 2 * Math.PI * radius;
  const v = playable > 0 ? Math.min(1, r.watched / playable) : 0;
  const done = v >= 1;
  const face = size - 2 * stroke - 4;
  return (
    <View accessible={false} style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={colors.fill3} strokeWidth={stroke} fill="none" />
        {v > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={colors.foreground}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={done ? undefined : `${Math.max(0.04, v) * c} ${c}`}
          />
        ) : null}
      </Svg>
      <View style={{ opacity: v === 0 ? 0.6 : 1 }}>
        <Avatar name={r.name} url={r.avatarUrl} size={face} />
      </View>
      {done ? (
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: 20,
            height: 20,
            borderRadius: 10,
            borderWidth: 2,
            borderColor: ground ?? colors.background,
            backgroundColor: colors.foreground,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="check" size={10} strokeWidth={3.5} color={colors.background} />
        </View>
      ) : null}
    </View>
  );
}
