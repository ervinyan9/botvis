import { useCallback, useEffect, useRef } from "react";
import { Platform } from "react-native";

import {
  createAfterModalDismissScheduler,
  type AfterModalDismissScheduler,
} from "./modalTransition.logic";

export function useAfterModalDismiss(fallbackMs?: number) {
  const schedulerRef = useRef<AfterModalDismissScheduler | null>(null);
  if (schedulerRef.current === null) {
    schedulerRef.current = createAfterModalDismissScheduler({
      waitForDismiss: Platform.OS === "ios",
      fallbackMs,
    });
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending fallback timer on unmount
  useEffect(() => () => schedulerRef.current?.cancel(), []);

  const schedule = useCallback((action: () => void) => {
    schedulerRef.current?.schedule(action);
  }, []);

  const onDismiss = useCallback(() => {
    schedulerRef.current?.notifyDismissed();
  }, []);

  return { schedule, onDismiss } as const;
}
