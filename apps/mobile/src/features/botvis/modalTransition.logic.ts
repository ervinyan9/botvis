export interface AfterModalDismissSchedulerOptions {
  readonly waitForDismiss: boolean;
  readonly fallbackMs?: number | undefined;
  readonly setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

export interface AfterModalDismissScheduler {
  readonly schedule: (action: () => void) => void;
  readonly notifyDismissed: () => void;
  readonly cancel: () => void;
}

const DEFAULT_MODAL_DISMISS_FALLBACK_MS = 360;

/**
 * Sequences navigation or a chained Modal presentation after an iOS native Modal
 * finishes dismissing, with a bounded fallback timer so actions never stall if
 * UIKit skips `onDismiss`.
 */
export function createAfterModalDismissScheduler(
  options: AfterModalDismissSchedulerOptions,
): AfterModalDismissScheduler {
  const fallbackMs = options.fallbackMs ?? DEFAULT_MODAL_DISMISS_FALLBACK_MS;
  const setTimer = options.setTimer ?? setTimeout;
  const clearTimer = options.clearTimer ?? clearTimeout;

  let pendingAction: (() => void) | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const clearPending = () => {
    if (fallbackTimer !== null) {
      clearTimer(fallbackTimer);
      fallbackTimer = null;
    }
    pendingAction = null;
  };

  const flush = () => {
    const action = pendingAction;
    clearPending();
    action?.();
  };

  return {
    schedule(action) {
      clearPending();
      if (!options.waitForDismiss) {
        action();
        return;
      }
      pendingAction = action;
      fallbackTimer = setTimer(flush, fallbackMs);
    },
    notifyDismissed() {
      flush();
    },
    cancel() {
      clearPending();
    },
  };
}
