import type { RunStreamEvent, RunStreamResumeSnapshot } from "@botvis/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  clearActiveRunCursor,
  createRunStreamResumer,
  getActiveRunCursor,
  listActiveRunCursors,
  trackActiveRunCursor,
  type StorageLike,
} from "./runStreamResume.ts";

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function makeRunEvent(
  runId: string,
  eventSeq: number,
  kind: string,
  status: string,
  message: string,
): RunStreamEvent {
  return {
    runId,
    eventSeq,
    kind,
    status,
    message,
    payload: { runId, status, message },
    occurredAt: "2026-12-23T10:00:00.000Z",
  };
}

describe("runStreamResume cursor persistence and breakpoint reconnection", () => {
  it("persists active runId/eventSeq cursor, resumes missed events after reload, streams live events, and cleans up on completion", async () => {
    const storage = createMemoryStorage();

    // Simulate pre-reload active run at eventSeq=2
    trackActiveRunCursor(
      {
        runId: "run-42",
        threadId: "botvis:conv:c1",
        botId: "bot-1",
        lastEventSeq: 2,
        status: "running",
      },
      storage,
    );
    expect(getActiveRunCursor("run-42", storage)?.lastEventSeq).toBe(2);
    expect(listActiveRunCursors({ threadId: "botvis:conv:c1" }, storage)).toHaveLength(1);

    let liveHandler: ((ev: RunStreamEvent) => void) | null = null;
    const closeSpy = vi.fn();

    const getRunEvents = vi.fn(
      async (runId: string, afterSeq = 0): Promise<RunStreamResumeSnapshot> => {
        expect(runId).toBe("run-42");
        expect(afterSeq).toBe(2);
        return {
          runId,
          status: "running",
          lastEventSeq: 4,
          active: true,
          events: [
            makeRunEvent(runId, 3, "run.progress", "running", "Step 3 recovered"),
            makeRunEvent(runId, 4, "run.progress", "running", "Step 4 recovered"),
          ],
        };
      },
    );

    const subscribeRunEvents = vi.fn(
      (
        _runId: string,
        afterSeq: number,
        handlers: {
          readonly onEvent: (ev: RunStreamEvent) => void;
        },
      ) => {
        expect(afterSeq).toBe(4);
        liveHandler = handlers.onEvent;
        return { close: closeSpy };
      },
    );

    const receivedSeqs: number[] = [];
    const onComplete = vi.fn();

    const resumer = createRunStreamResumer({
      api: { getRunEvents, subscribeRunEvents },
      runId: "run-42",
      threadId: "botvis:conv:c1",
      botId: "bot-1",
      storage,
      onEvents: (events) => {
        for (const ev of events) receivedSeqs.push(ev.eventSeq);
      },
      onComplete,
    });

    await resumer.start();

    expect(receivedSeqs).toEqual([3, 4]);
    expect(resumer.getLastSeq()).toBe(4);
    expect(getActiveRunCursor("run-42", storage)?.lastEventSeq).toBe(4);
    expect(subscribeRunEvents).toHaveBeenCalledTimes(1);

    // Duplicate seq=4 should be ignored, seq=5 processed
    liveHandler!(makeRunEvent("run-42", 4, "run.progress", "running", "Dup"));
    liveHandler!(makeRunEvent("run-42", 5, "run.progress", "running", "Live step 5"));
    expect(receivedSeqs).toEqual([3, 4, 5]);
    expect(getActiveRunCursor("run-42", storage)?.lastEventSeq).toBe(5);

    // Terminal event seq=6 auto-closes stream and clears sessionStorage cursor
    liveHandler!(makeRunEvent("run-42", 6, "run.completed", "completed", "Done"));
    expect(receivedSeqs).toEqual([3, 4, 5, 6]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({
      runId: "run-42",
      status: "completed",
      lastEventSeq: 6,
    });
    expect(getActiveRunCursor("run-42", storage)).toBeNull();
    expect(listActiveRunCursors({ threadId: "botvis:conv:c1" }, storage)).toHaveLength(0);
  });

  it("clears persisted cursor immediately if resumed snapshot is already terminal", async () => {
    const storage = createMemoryStorage();
    trackActiveRunCursor({ runId: "run-done", lastEventSeq: 1, status: "running" }, storage);

    const subscribeRunEvents = vi.fn();
    const onComplete = vi.fn();
    const resumer = createRunStreamResumer({
      api: {
        getRunEvents: async () => ({
          runId: "run-done",
          status: "completed",
          lastEventSeq: 3,
          active: false,
          events: [
            makeRunEvent("run-done", 2, "run.progress", "running", "Finalizing"),
            makeRunEvent("run-done", 3, "run.completed", "completed", "Completed"),
          ],
        }),
        subscribeRunEvents,
      },
      runId: "run-done",
      storage,
      onEvents: () => {},
      onComplete,
    });

    await resumer.start();
    expect(subscribeRunEvents).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledWith({
      runId: "run-done",
      status: "completed",
      lastEventSeq: 3,
    });
    expect(getActiveRunCursor("run-done", storage)).toBeNull();

    // Explicit clear helper works idempotently
    clearActiveRunCursor("run-done", storage);
    expect(getActiveRunCursor("run-done", storage)).toBeNull();
  });
});
