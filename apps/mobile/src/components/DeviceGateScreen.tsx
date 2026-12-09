/**
 * Full-screen block the (app) layout swaps in when touch_device returns
 * blocked: the account's device cap is full and this device holds no slot.
 * Every listed device is removable — the blocked device has no row of its
 * own — and freeing a slot retries the touch; an ok verdict clears
 * deviceBlocked in auth-context, which unmounts this screen.
 */
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert } from "react-native";
import { supabase } from "@/lib/supabase";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import { useThemeColors } from "@/lib/theme-context";
import { signOutAndCleanup } from "@/lib/notifications";
import { useCopy } from "@/lib/i18n";
import { SETTINGS_COPY } from "@/lib/i18n/messages/settings";
import { FocusedStep, StepTextAction } from "@/components/auth/FocusedStep";
import { Button } from "@/components/ui/Button";
import { GroupRow, GroupedList } from "@/components/ui/Group";
import { type IconName } from "@/components/ui/Icon";
import { listMyDevices, removeDevice, type UserDevice } from "@scoutable/shared/lib/devices-db";
import { partitionDevicesByActivity } from "@scoutable/shared/lib/device-boot";

const APP_ICON: Record<UserDevice["app"], IconName> = { web: "web", desktop: "laptop", mobile: "phone" };

export function DeviceGateScreen() {
  const { retryDeviceGate } = useAuth();
  const colors = useThemeColors();
  const t = useCopy(SETTINGS_COPY);
  /** Active (slot-holding) devices only; null = still loading. */
  const [devices, setDevices] = useState<UserDevice[] | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);

  const load = useCallback(() => {
    listMyDevices(supabase)
      .then((all) => setDevices(partitionDevicesByActivity(all).active))
      .catch(() => setDevices([]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRemove(d: UserDevice) {
    setRemovingId(d.deviceId);
    try {
      await removeDevice(supabase, d.deviceId);
      trackEvent("device_removed", { source: "gate", target_app: d.app });
      setDevices((prev) => prev?.filter((x) => x.deviceId !== d.deviceId) ?? prev);
      // On an ok verdict auth-context flips deviceBlocked and this unmounts.
      await retryDeviceGate();
    } catch {
      Alert.alert(t.removeFailed, t.tryAgain);
    } finally {
      setRemovingId(null);
    }
  }

  function confirmRemove(d: UserDevice) {
    const name = d.deviceName ?? d.platform ?? t.unknownDevice;
    Alert.alert(t.removeTitle, t.removeBody(name), [
      { text: t.cancel, style: "cancel" },
      { text: t.remove, style: "destructive", onPress: () => void handleRemove(d) },
    ]);
  }

  async function handleRetry() {
    setRetrying(true);
    try {
      await retryDeviceGate();
      // Still blocked (and mounted): refresh who's holding the slots.
      load();
    } finally {
      setRetrying(false);
    }
  }

  function handleSignOut() {
    trackEvent("device_gate_signed_out");
    void signOutAndCleanup();
  }

  // A focused step: what happened in the title, the devices holding the
  // slots (each removable, which retries at once), Try again at the foot.
  return (
    <FocusedStep
      wordmark
      title={t.gateTitle}
      subtitle={devices && devices.length > 0 ? t.gateBody(devices.length) : t.gateBodyNone}
      action={
        <Button size="xl" onPress={handleRetry} loading={retrying}>
          {t.tryAgain}
        </Button>
      }
      secondary={<StepTextAction label={t.signOut} onPress={handleSignOut} />}
    >
      {devices === null ? (
        <ActivityIndicator color={colors.mutedForeground} />
      ) : devices.length > 0 ? (
        <GroupedList large inset={50}>
          {devices.map((d) => {
            const name = d.deviceName ?? d.platform ?? t.unknownDevice;
            return (
              <GroupRow
                key={d.deviceId}
                large
                icon={APP_ICON[d.app] ?? "web"}
                label={name}
                description={t.appKind[d.app]}
                trailing={
                  removingId === d.deviceId ? (
                    <ActivityIndicator color={colors.mutedForeground} />
                  ) : (
                    <Button
                      variant="ghost"
                      size="xs"
                      textClassName="text-destructive"
                      disabled={removingId !== null}
                      accessibilityLabel={t.removeNamed(name)}
                      onPress={() => confirmRemove(d)}
                    >
                      {t.remove}
                    </Button>
                  )
                }
              />
            );
          })}
        </GroupedList>
      ) : null}
    </FocusedStep>
  );
}
