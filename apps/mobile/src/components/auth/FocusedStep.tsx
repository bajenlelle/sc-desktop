/**
 * One step of a focused flow (signing in, signing up, joining a club, the
 * team step), the web's components/ui/focused-step.tsx: the whole screen for
 * one question, after Airbnb's hosting flow. At the top a thin segmented
 * progress line when the flow has several steps (else the wordmark, or
 * nothing), then a large title, the content, and a bar at the foot that
 * rides on the keyboard: "Tillbaka" as an underlined text button on the
 * left, the one ink action on the right (full width when there's no way
 * back), quiet text actions under it. Enters once (a fade under Reduce Motion).
 */
import { useEffect, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { Tappable } from "@/components/ui/Tappable";
import { Text } from "@/components/ui/Text";
import { Wordmark } from "@/components/ui/Wordmark";
import { titleStyle } from "@/lib/fonts";
import { springs } from "@/lib/motion";
import { useKeyboardLift } from "@/lib/use-keyboard-lift";
import { useThemeColors } from "@/lib/theme-context";

const GUTTER = 20;

/** The step's title (28–34 pt on a screen) and its one line under it. */
export function StepTitle({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <View style={{ paddingTop: 24, paddingBottom: 22 }}>
      <Text accessibilityRole="header" style={titleStyle(30)}>
        {title}
      </Text>
      {subtitle ? (
        typeof subtitle === "string" ? (
          <Text className="mt-2.5 text-muted-foreground">{subtitle}</Text>
        ) : (
          <View className="mt-2.5">{subtitle}</View>
        )
      ) : null}
    </View>
  );
}

function Segment({ on }: { on: boolean }) {
  const p = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    p.value = withSpring(on ? 1 : 0, springs.gentle);
  }, [on, p]);
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: p.value }] }));
  return (
    <View className="flex-1 overflow-hidden rounded-full bg-fill-3" style={{ height: 3 }}>
      <Animated.View style={[StyleSheet.absoluteFill, { transformOrigin: "left" }, fill]}>
        <View className="flex-1 rounded-full bg-foreground" />
      </Animated.View>
    </View>
  );
}

/** The thin progress line: one segment per step, the ones done in ink. */
export function StepProgress({ step, steps, label }: { step: number; steps: number; label?: string }) {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 1, max: steps, now: step }}
      className="flex-row items-center gap-1"
      style={{ height: 24 }}
    >
      {Array.from({ length: steps }, (_, i) => (
        <Segment key={i} on={i + 1 <= step} />
      ))}
    </View>
  );
}

/** An underlined ink text button: "Tillbaka", "Glömt lösenordet?", "Skapa ett konto". */
export function StepLink({ label, onPress, accessibilityLabel }: { label: string; onPress: () => void; accessibilityLabel?: string }) {
  return (
    <Tappable
      scaleTo={0.97}
      hitSlop={8}
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      className={({ pressed }) => (pressed ? "min-h-11 justify-center opacity-60" : "min-h-11 justify-center")}
    >
      <Text className="font-semibold text-foreground underline">{label}</Text>
    </Tappable>
  );
}

/** A quiet text action under the primary button ("Hoppa över", "Logga ut"). */
export function StepTextAction({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Tappable
      scaleTo={0.97}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      className={({ pressed }) => (pressed ? "min-h-11 justify-center rounded-full px-4 bg-fill-2" : "min-h-11 justify-center rounded-full px-4")}
    >
      <Text variant="callout" className="font-medium text-muted-foreground">
        {label}
      </Text>
    </Tappable>
  );
}

/** "Ny på Scoutable? Skapa ett konto": a muted question and its link. */
export function StepSwitch({ question, action, onPress }: { question: string; action: string; onPress: () => void }) {
  return (
    <View className="mt-6 flex-row flex-wrap items-center gap-x-1.5">
      <Text variant="callout" className="text-muted-foreground">
        {question}
      </Text>
      <StepLink label={action} onPress={onPress} />
    </View>
  );
}

export interface StepBarProps {
  /** Above the action: a summary of the choice (the chosen team). */
  above?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  /** The one primary action, a `Button size="xl"`. */
  action?: ReactNode;
  /** Quiet text actions under it. */
  secondary?: ReactNode;
}

/**
 * The foot of a focused step, in the layout's flow so the content above
 * shrinks rather than slides under it. It rides on the keyboard (the same
 * lift as Screen's bottom slot) and pads for the home indicator.
 */
export function StepBar({ above, onBack, backLabel, action, secondary }: StepBarProps) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const lift = useKeyboardLift();
  const spacer = useAnimatedStyle(() => ({ height: lift.value }));
  return (
    <>
      <View
        style={{
          paddingHorizontal: GUTTER,
          paddingTop: 12,
          paddingBottom: insets.bottom + 8,
          backgroundColor: colors.background,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.separator,
        }}
      >
        {above ? <View style={{ paddingBottom: 12 }}>{above}</View> : null}
        {onBack || action ? (
          <View className="flex-row items-center gap-4">
            {onBack ? <StepLink label={backLabel ?? ""} onPress={onBack} /> : null}
            {action ? <View style={onBack ? { marginLeft: "auto", width: "58%", maxWidth: 256 } : { flex: 1 }}>{action}</View> : null}
          </View>
        ) : null}
        {secondary ? <View className="flex-row flex-wrap items-center justify-center pt-1">{secondary}</View> : null}
      </View>
      <Animated.View style={spacer} />
    </>
  );
}

export interface FocusedStepProps extends StepBarProps {
  /** 1-based; with `steps` above 1, draws the progress line. */
  step?: number;
  steps?: number;
  /** Read out with the progress line ("Steg 1 av 2"). */
  progressLabel?: string;
  /** The wordmark at the top (the signed-out screens) when there's no progress line. */
  wordmark?: boolean;
  title?: string;
  subtitle?: ReactNode;
  /**
   * false: the content is a list that scrolls itself (the team picker) and
   * draws the title in its header with StepTitle.
   */
  scroll?: boolean;
  children?: ReactNode;
}

export function FocusedStep({
  step,
  steps,
  progressLabel,
  wordmark = false,
  title,
  subtitle,
  scroll = true,
  children,
  ...bar
}: FocusedStepProps) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const reduced = useReducedMotion();
  // One entrance: up and in on a gentle spring, a fade under Reduce Motion.
  const enter = useSharedValue(0);
  useEffect(() => {
    enter.value = reduced ? withTiming(1, { duration: 180 }) : withSpring(1, springs.gentle);
  }, [enter, reduced]);
  const enterStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: reduced ? 0 : (1 - enter.value) * 16 }],
  }));

  const showProgress = !!steps && steps > 1 && !!step;
  const top = showProgress ? (
    <StepProgress step={step!} steps={steps!} label={progressLabel} />
  ) : wordmark ? (
    <View style={{ height: 24, justifyContent: "center" }}>
      <Wordmark height={20} />
    </View>
  ) : null;
  const hasBar = !!(bar.action || bar.secondary || bar.onBack || bar.above);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {scroll ? (
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 12, paddingBottom: 24, paddingHorizontal: GUTTER }}
        >
          <Animated.View style={[{ width: "100%", maxWidth: 480, alignSelf: "center" }, enterStyle]}>
            {top}
            {title ? <StepTitle title={title} subtitle={subtitle} /> : null}
            {children}
          </Animated.View>
        </ScrollView>
      ) : (
        <Animated.View style={[{ flex: 1, paddingTop: insets.top + 12 }, enterStyle]}>
          {top ? <View style={{ paddingHorizontal: GUTTER }}>{top}</View> : null}
          {children}
        </Animated.View>
      )}
      {hasBar ? <StepBar {...bar} /> : null}
    </View>
  );
}
