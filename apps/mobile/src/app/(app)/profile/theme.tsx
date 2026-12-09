import { COLOR_THEMES } from "@scoutable/shared/lib/themes";
import { useAppTheme } from "@/lib/theme-context";
import { ThemeGrid } from "@/components/AppearanceSection";
import { SheetBackButton } from "@/components/shell/GlassButton";
import { Screen } from "@/components/shell/Screen";
import { Text } from "@/components/ui/Text";
import { useCopy } from "@/lib/i18n";
import { SETTINGS_COPY } from "@/lib/i18n/messages/settings";

/** Settings › Theme: one theme for light mode and one for dark, as swatches. */
export default function ThemePage() {
  const { slots } = useAppTheme();
  const t = useCopy(SETTINGS_COPY);
  return (
    <Screen title={t.theme} sheet leading={<SheetBackButton />} grouped contentClassName="pt-0">
      <ThemeGrid heading={t.lightThemes} themes={COLOR_THEMES.filter((t) => t.mode === "light")} chosen={slots.light} />
      <ThemeGrid heading={t.darkThemes} themes={COLOR_THEMES.filter((t) => t.mode === "dark")} chosen={slots.dark} />
      <Text variant="footnote" className="px-4 pb-2 pt-5 text-muted-foreground">
        {t.themeFooter}
      </Text>
    </Screen>
  );
}
