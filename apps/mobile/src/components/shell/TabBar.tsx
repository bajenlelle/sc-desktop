/**
 * The app's tab bar, the same on iOS and Android (Linear's approach to iOS 26:
 * its own frosted bar rather than the system's, which can't be reshaped and
 * ignores the app's colours). The page's material under it (Material: blur on
 * iOS, solid on Android and under Reduce Transparency), a hairline on top,
 * monochrome items: the current one in the text colour with a heavier
 * stroke, the others muted. A small ink dot marks new playlists.
 *
 * Players: Playlists · Reports · Me. Coaches: Shared by me · Shared with me
 * (two views of /playlists, through `view`) · Reports once one has reached
 * them. Content scrolls under the bar; screens pad by `useTabBarSpace`.
 */
import { View } from "react-native";
import { router, useGlobalSearchParams, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Material, useSolidMaterial } from "@/components/shell/Material";
import { TAB_BAR_ROW } from "@/components/shell/tab-bar-space";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { selectionHaptic } from "@/lib/haptics";
import { pressScale } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme-context";

export type TabKey = "playlists" | "reports" | "me" | "by-me" | "with-me";

export interface TabItem {
  key: TabKey;
  label: string;
  icon: IconName;
  pathname: "/playlists" | "/reports" | "/highlights";
  view?: "by-me" | "with-me";
  /** New items behind it (a dot, not a count: the list says how many). */
  dot?: boolean;
  /** Spoken with the label ("Playlists, 3 new"). */
  accessibilityLabel?: string;
}

export function TabBar({ items }: { items: TabItem[] }) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const solid = useSolidMaterial();
  const pathname = usePathname();
  const { view } = useGlobalSearchParams<{ view?: string }>();
  const currentView = view === "with-me" ? "with-me" : "by-me";

  const isActive = (t: TabItem) =>
    t.pathname === "/playlists"
      ? pathname === "/playlists" && (!t.view || t.view === currentView)
      : pathname === t.pathname || pathname.startsWith(`${t.pathname}/`);

  const go = (t: TabItem) => {
    if (isActive(t)) return;
    selectionHaptic();
    if (t.pathname === "/playlists" && pathname === "/playlists" && t.view) {
      // The coach's two views share the route: switch in place.
      router.setParams({ view: t.view });
      return;
    }
    router.navigate(t.view ? { pathname: t.pathname, params: { view: t.view } } : t.pathname);
  };

  return (
    <View
      accessibilityRole="tablist"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        paddingBottom: Math.max(insets.bottom, 8),
        // A soft shadow lifts the bar off busy content (Linear's glass); hidden where the bar is solid.
        shadowColor: "#000",
        shadowOpacity: solid ? 0 : 0.08,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: -2 },
      }}
    >
      <Material style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: 1, backgroundColor: colors.separator }} />
      <View style={{ height: TAB_BAR_ROW, flexDirection: "row", paddingHorizontal: 8 }}>
        {items.map((t) => {
          const active = isActive(t);
          const tint = active ? colors.foreground : colors.mutedForeground;
          return (
            <Tappable
              key={t.key}
              scaleTo={pressScale.tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={t.accessibilityLabel ?? t.label}
              onPress={() => go(t)}
              style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 3, paddingTop: 4 }}
            >
              <View>
                <Icon name={t.icon} size={24} strokeWidth={active ? 2.25 : 1.75} color={tint} />
                {t.dot ? (
                  <View
                    style={{
                      position: "absolute",
                      top: -1,
                      right: -5,
                      width: 9,
                      height: 9,
                      borderRadius: 4.5,
                      backgroundColor: colors.foreground,
                      borderWidth: 1.5,
                      borderColor: colors.background,
                    }}
                  />
                ) : null}
              </View>
              <Text
                maxFontSizeMultiplier={1.2}
                numberOfLines={1}
                style={{ fontSize: 11, lineHeight: 13, letterSpacing: 0.06, color: tint }}
                className={active ? "font-semibold" : "font-medium"}
              >
                {t.label}
              </Text>
            </Tappable>
          );
        })}
      </View>
    </View>
  );
}
