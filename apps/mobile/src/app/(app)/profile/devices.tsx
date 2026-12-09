import { SheetBackButton } from "@/components/shell/GlassButton";
import { Screen } from "@/components/shell/Screen";
import { DevicesSection } from "@/components/DevicesSection";
import { useCopy } from "@/lib/i18n";
import { SETTINGS_COPY } from "@/lib/i18n/messages/settings";

/** Settings › Devices: where the account is signed in, each removable. */
export default function DevicesPage() {
  const t = useCopy(SETTINGS_COPY);
  return (
    <Screen title={t.devices} sheet leading={<SheetBackButton />} grouped contentClassName="px-4 pt-2">
      <DevicesSection />
    </Screen>
  );
}
