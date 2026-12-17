import { describe, expect, it, vi } from "vite-plus/test";

import { createAfterModalDismissScheduler } from "./modalTransition.logic";

describe("createAfterModalDismissScheduler", () => {
  it("runs immediately when waitForDismiss is false", () => {
    const action = vi.fn();
    const scheduler = createAfterModalDismissScheduler({ waitForDismiss: false });

    scheduler.schedule(action);

    expect(action).toHaveBeenCalledTimes(1);
  });

  it("defers until notifyDismissed on iOS and fires only once even after fallback elapses", () => {
    vi.useFakeTimers();
    try {
      const action = vi.fn();
      const scheduler = createAfterModalDismissScheduler({
        waitForDismiss: true,
        fallbackMs: 300,
      });

      scheduler.schedule(action);
      expect(action).not.toHaveBeenCalled();

      scheduler.notifyDismissed();
      expect(action).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(500);
      scheduler.notifyDismissed();
      expect(action).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fires via fallback timer if notifyDismissed never arrives, and ignores a late dismiss", () => {
    vi.useFakeTimers();
    try {
      const action = vi.fn();
      const scheduler = createAfterModalDismissScheduler({
        waitForDismiss: true,
        fallbackMs: 250,
      });

      scheduler.schedule(action);
      vi.advanceTimersByTime(250);
      expect(action).toHaveBeenCalledTimes(1);

      scheduler.notifyDismissed();
      expect(action).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("replaces earlier pending actions and cancels cleanly on unmount", () => {
    vi.useFakeTimers();
    try {
      const first = vi.fn();
      const second = vi.fn();
      const scheduler = createAfterModalDismissScheduler({
        waitForDismiss: true,
        fallbackMs: 250,
      });

      scheduler.schedule(first);
      scheduler.schedule(second);
      scheduler.cancel();

      vi.advanceTimersByTime(400);
      scheduler.notifyDismissed();

      expect(first).not.toHaveBeenCalled();
      expect(second).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
