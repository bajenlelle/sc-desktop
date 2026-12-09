/**
 * A playlist's or a clip's picture: a real frame from the clip (lib/clip-frames),
 * fading in over a neutral fill. Until the frame is there, or when there is
 * no clip, `fallback` shows (a crest, a play glyph). `children` sit on top
 * (a "New" label, a progress bar). Decorative: rows say it in words.
 */
import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import type { VideoThumbnail } from "expo-video";
import { cachedFrame, loadFrame } from "@/lib/clip-frames";
import { Icon } from "@/components/ui/Icon";
import { useThemeColors } from "@/lib/theme-context";

export function ClipFrame({
  url,
  radius = 10,
  fallback,
  style,
  children,
}: {
  url: string | null | undefined;
  radius?: number;
  fallback?: ReactNode;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const colors = useThemeColors();
  const [frame, setFrame] = useState<VideoThumbnail | null>(() => {
    const hit = url ? cachedFrame(url) : undefined;
    return hit && hit !== "failed" ? hit : null;
  });
  useEffect(() => {
    if (!url) return;
    let live = true;
    loadFrame(url).then((e) => {
      if (live) setFrame(e === "failed" ? null : e);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[{ borderRadius: radius, overflow: "hidden", backgroundColor: colors.fill2, alignItems: "center", justifyContent: "center" }, style]}
    >
      {frame ? null : (fallback ?? <Icon name="play" size={18} color={colors.mutedForeground} />)}
      {frame ? <Image source={frame} style={StyleSheet.absoluteFill} contentFit="cover" transition={250} /> : null}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.separator }]} />
      {children}
    </View>
  );
}
