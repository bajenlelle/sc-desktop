/**
 * "Who are you?" on the phone (the web's ClaimPlayer): the team's roster as a
 * portrait grid, two columns at 4:5, the number and name on a shade at the
 * foot; the app's guess is chosen when it opens (a 2 pt ink outline marks the
 * choice). The one action, "This is me", sits in the screen's bottom slot.
 * Then ClaimDone: the portrait full bleed on its white, a light tint of the
 * team colour where it ends, "YOU'RE IN, PEDRO." in the condensed face, one button.
 */
import { useState } from "react";
import { Modal, StatusBar, StyleSheet, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import Animated, { FadeIn, FadeInDown, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { rosterPlayerName, type RosterPlayer } from "@scoutable/shared/lib/roster-match";
import type { PlayerCopy } from "@scoutable/shared/lib/player-copy";
import { displayStyle, interStyle, titleStyle } from "@/lib/fonts";
import { initials } from "@/lib/format";
import { springs } from "@/lib/motion";
import { selectionHaptic } from "@/lib/haptics";
import { useThemeColors } from "@/lib/theme-context";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { lightTint } from "@/components/me/format";

export function ClaimHeader({ t }: { t: PlayerCopy }) {
  return (
    <View className="gap-2 px-4 pb-4 pt-2">
      <Text accessibilityRole="header" maxFontSizeMultiplier={1.3} style={titleStyle(32)}>
        {t.claimTitle}
      </Text>
      <Text className="text-muted-foreground">{t.claimBody}</Text>
    </View>
  );
}

export function RosterGrid({
  roster,
  chosen,
  onChoose,
  t,
}: {
  roster: (RosterPlayer & { teamName?: string })[];
  chosen: string | null;
  onChoose: (p: RosterPlayer) => void;
  t: PlayerCopy;
}) {
  const { width } = useWindowDimensions();
  const gap = 10;
  const tileW = Math.floor((width - 32 - gap) / 2);
  return (
    <View className="flex-row flex-wrap px-4" style={{ gap }}>
      {roster.map((p) => (
        <PlayerTile key={p.personId} player={p} width={tileW} chosen={chosen === p.personId} onPress={() => onChoose(p)} t={t} />
      ))}
    </View>
  );
}

function PlayerTile({ player, width, chosen, onPress, t }: { player: RosterPlayer & { teamName?: string }; width: number; chosen: boolean; onPress: () => void; t: PlayerCopy }) {
  const colors = useThemeColors();
  const [broken, setBroken] = useState(false);
  const photo = playerPhotoUrl(MEDIA_BASE, player.photoKey, "M1");
  const name = rosterPlayerName(player);
  return (
    <Tappable
      scaleTo={0.97}
      accessibilityRole="radio"
      accessibilityState={{ selected: chosen }}
      accessibilityLabel={[player.shirtNumber ? t.number(player.shirtNumber) : null, name, player.teamName].filter(Boolean).join(", ")}
      onPress={() => {
        selectionHaptic();
        onPress();
      }}
      // An explicit height: aspectRatio on a Pressable collapsed the tile to nothing.
      style={{ width, height: Math.round((width * 5) / 4), borderRadius: 14, overflow: "hidden", backgroundColor: photo && !broken ? "#ffffff" : colors.fill2 }}
    >
      {photo && !broken ? (
        <Image source={{ uri: photo }} onError={() => setBroken(true)} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" transition={200} />
      ) : (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
          <Text style={[interStyle(600), { fontSize: 36, color: colors.mutedForeground }]}>{initials(name)}</Text>
        </View>
      )}
      <Svg style={styles.shade} width="100%" height="45%" preserveAspectRatio="none" viewBox="0 0 10 10">
        <Defs>
          <LinearGradient id="tileShade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000" stopOpacity={0} />
            <Stop offset="1" stopColor="#000" stopOpacity={0.72} />
          </LinearGradient>
        </Defs>
        <Rect width="10" height="10" fill="url(#tileShade)" />
      </Svg>
      <View style={styles.tileText}>
        {player.shirtNumber ? (
          <Text maxFontSizeMultiplier={1.2} style={[displayStyle(800), { color: "#fff", fontSize: 22, lineHeight: 22, paddingTop: 3 }]}>
            {player.shirtNumber}
          </Text>
        ) : null}
        <Text maxFontSizeMultiplier={1.2} numberOfLines={2} style={[interStyle(600), { color: "#fff", fontSize: 14, lineHeight: 17 }]}>
          {name}
        </Text>
        {player.teamName ? (
          <Text maxFontSizeMultiplier={1.2} numberOfLines={1} style={[interStyle(400), { color: "rgba(255,255,255,0.75)", fontSize: 12, lineHeight: 15 }]}>
            {player.teamName}
          </Text>
        ) : null}
      </View>
      {chosen ? (
        // An ink ring with a gap in the page colour inside it, so it reads against a white portrait too.
        <>
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 14, borderWidth: 3, borderColor: colors.foreground }]} />
          <View pointerEvents="none" style={{ position: "absolute", left: 3, right: 3, top: 3, bottom: 3, borderRadius: 11, borderWidth: 3, borderColor: colors.background }} />
        </>
      ) : null}
    </Tappable>
  );
}

export function ClaimDone({
  visible,
  name,
  photoUrl,
  tint,
  t,
  onContinue,
}: {
  visible: boolean;
  name: string;
  photoUrl: string | null;
  tint: string;
  t: PlayerCopy;
  onContinue: () => void;
}) {
  const insets = useSafeAreaInsets();
  const first = name.split(/\s+/)[0] ?? name;
  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent onRequestClose={onContinue}>
      {/* The portrait is on white at the top, so the status bar text is dark. */}
      <StatusBar barStyle="dark-content" />
      <View style={{ flex: 1, backgroundColor: "#000" }}>
        <View style={[styles.photoArea, { backgroundColor: lightTint(tint) }]}>
          {photoUrl ? (
            <Animated.View entering={FadeIn.duration(500).reduceMotion(ReduceMotion.System)} style={StyleSheet.absoluteFill}>
              <Image source={{ uri: photoUrl }} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" />
            </Animated.View>
          ) : null}
        </View>
        <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 10 10" pointerEvents="none">
          <Defs>
            <LinearGradient id="doneShade" x1="0" y1="1" x2="0" y2="0">
              <Stop offset="0" stopColor="#000" stopOpacity={1} />
              <Stop offset="0.35" stopColor="#000" stopOpacity={0.7} />
              <Stop offset="0.7" stopColor="#000" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect width="10" height="10" fill="url(#doneShade)" />
        </Svg>
        <Animated.View
          entering={FadeInDown.springify().damping(springs.gentle.damping ?? 41).stiffness(springs.gentle.stiffness ?? 421).delay(150).reduceMotion(ReduceMotion.System)}
          style={{ marginTop: "auto", paddingHorizontal: 20, paddingBottom: insets.bottom + 20 }}
        >
          <Text maxFontSizeMultiplier={1.2} style={[displayStyle(800), { color: "#fff", fontSize: 64, lineHeight: 60, paddingTop: 8, textTransform: "uppercase" }]}>
            {t.doneTitle(first)}
          </Text>
          <Text style={{ color: "rgba(255,255,255,0.75)", marginTop: 12, fontSize: 17, lineHeight: 23 }}>{t.doneBody}</Text>
          <Tappable
            scaleTo={0.98}
            accessibilityRole="button"
            onPress={onContinue}
            style={{ marginTop: 28, height: 50, borderRadius: 12, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" }}
          >
            <Text style={[interStyle(600), { color: "#111", fontSize: 16 }]}>{t.doneAction}</Text>
          </Tappable>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shade: { position: "absolute", left: 0, right: 0, bottom: 0 },
  tileText: { position: "absolute", left: 10, right: 10, bottom: 9, gap: 1 },
  photoArea: { position: "absolute", left: 0, right: 0, top: 0, height: "78%", overflow: "hidden" },
});
