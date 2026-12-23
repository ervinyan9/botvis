import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { Animated, Easing, useAnimatedValue, View, type ColorValue } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { useDeadlinePassed } from "../../lib/clock";
import { stepThreadFeedLoadingDelay, threadFeedLoadingDeadline } from "./threadContentPresentation";

const SKELETON_STATIC_OPACITY = 0.78;
const SKELETON_PULSE_MIN_OPACITY = 0.42;
const SKELETON_PULSE_MAX_OPACITY = 0.92;
const SKELETON_PULSE_HALF_CYCLE_MS = 850;

export function useThreadFeedLoadingVisible(key: string, waiting: boolean): boolean {
  const [state, setState] = useState(() =>
    stepThreadFeedLoadingDelay(null, { key, waiting }, Date.now),
  );
  const next = stepThreadFeedLoadingDelay(state, { key, waiting }, Date.now);
  if (next !== state) setState(next);
  const deadlinePassed = useDeadlinePassed(threadFeedLoadingDeadline(next));
  return waiting && deadlinePassed;
}

export function ThreadFeedLoadingState(props: {
  readonly topInset: number;
  readonly bottomInset: number;
  readonly horizontalPadding: number;
  readonly indicatorColor: ColorValue;
  readonly label: string;
}) {
  const appIsActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const screenIsFocused = useIsFocused();
  const pulseOpacity = useAnimatedValue(SKELETON_STATIC_OPACITY, { useNativeDriver: true });
  const shouldAnimate = !reducedMotion && appIsActive && screenIsFocused;

  // Uses a native Animated value instead of Reanimated so loading pulses do not
  // compete with React commits while the thread snapshot hydrates.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the native skeleton opacity loop while visible and active, and stops it on cleanup
  useEffect(() => {
    if (!shouldAnimate) {
      pulseOpacity.setValue(SKELETON_STATIC_OPACITY);
      return;
    }
    pulseOpacity.setValue(SKELETON_PULSE_MAX_OPACITY);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseOpacity, {
          toValue: SKELETON_PULSE_MIN_OPACITY,
          duration: SKELETON_PULSE_HALF_CYCLE_MS,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseOpacity, {
          toValue: SKELETON_PULSE_MAX_OPACITY,
          duration: SKELETON_PULSE_HALF_CYCLE_MS,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulseOpacity, shouldAnimate]);

  return (
    <View
      style={{
        flex: 1,
        justifyContent: "flex-end",
        overflow: "hidden",
        paddingTop: props.topInset + 16,
        paddingBottom: props.bottomInset + 20,
        paddingHorizontal: props.horizontalPadding,
      }}
    >
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ opacity: pulseOpacity, gap: 20 }}
      >
        <View style={{ gap: 16 }}>
          <View
            className="self-end rounded-[20px] rounded-br-[7px] border border-border-subtle bg-row-hover"
            style={{ width: "58%", maxWidth: 240, height: 44 }}
          />
          <View className="px-1" style={{ gap: 9 }}>
            <View className="h-3 rounded-full bg-row-hover" style={{ width: "88%" }} />
            <View className="h-3 rounded-full bg-row-hover" style={{ width: "72%" }} />
            <View className="h-3 rounded-full bg-row-hover" style={{ width: "46%" }} />
          </View>
        </View>

        <View style={{ gap: 16 }}>
          <View
            className="self-end rounded-[20px] rounded-br-[7px] border border-border-subtle bg-row-hover"
            style={{ width: "42%", maxWidth: 180, height: 36 }}
          />
          <View className="px-1" style={{ gap: 9 }}>
            <View className="h-3 rounded-full bg-row-hover" style={{ width: "80%" }} />
            <View className="h-3 rounded-full bg-row-hover" style={{ width: "56%" }} />
          </View>
        </View>
      </Animated.View>

      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={props.label}
        accessibilityState={{ busy: true }}
        className="mt-6 self-center flex-row items-center gap-2 rounded-full border border-border-subtle bg-card px-3.5 py-2"
      >
        <AppActivityIndicator size="small" color={props.indicatorColor} />
        <Text className="font-t3-medium text-xs text-foreground-muted">{props.label}</Text>
      </View>
    </View>
  );
}
