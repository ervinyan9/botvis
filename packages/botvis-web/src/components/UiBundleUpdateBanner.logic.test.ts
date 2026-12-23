import type { DomainEvent } from "@botvis/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  dismissUiBundleBanner,
  getVisibleUiBundleVersion,
  INITIAL_UI_BUNDLE_BANNER_STATE,
  reduceUiBundleBannerEvent,
} from "./UiBundleUpdateBanner.logic.ts";

function makeEvent(type: string, payload: Record<string, unknown>, seq: number): DomainEvent {
  return {
    id: `ev-${seq}`,
    sequence: seq,
    globalSeq: seq,
    aggregateType: "system",
    aggregateId: "ui-bundle",
    type,
    payload,
    occurredAt: "2026-12-23T10:00:00.000Z",
  };
}

describe("UiBundleUpdateBanner persistent state logic", () => {
  it("locks availableVersion across subsequent unrelated SSE events", () => {
    let state = INITIAL_UI_BUNDLE_BANNER_STATE;
    expect(getVisibleUiBundleVersion(state)).toBeNull();

    state = reduceUiBundleBannerEvent(
      state,
      makeEvent("ui.bundle_updated", { activeVersion: "2.3.0" }, 1),
    );
    expect(getVisibleUiBundleVersion(state)).toBe("2.3.0");

    // Subsequent unrelated SSE events must NOT clear or hide the banner!
    state = reduceUiBundleBannerEvent(
      state,
      makeEvent("thread.context_updated", { threadId: "t-1" }, 2),
    );
    state = reduceUiBundleBannerEvent(
      state,
      makeEvent("managed_system.data_changed", { appSlug: "crm" }, 3),
    );
    expect(getVisibleUiBundleVersion(state)).toBe("2.3.0");
  });

  it("hides dismissed version and resurfaces only when a newer bundle version arrives", () => {
    let state = reduceUiBundleBannerEvent(
      INITIAL_UI_BUNDLE_BANNER_STATE,
      makeEvent("ui.bundle_updated", { activeVersion: "2.3.0" }, 1),
    );
    state = dismissUiBundleBanner(state);
    expect(getVisibleUiBundleVersion(state)).toBeNull();

    // Unrelated event stays dismissed
    state = reduceUiBundleBannerEvent(state, makeEvent("task.updated", { taskId: "t-1" }, 2));
    expect(getVisibleUiBundleVersion(state)).toBeNull();

    // Newer version resurfaces banner
    state = reduceUiBundleBannerEvent(
      state,
      makeEvent("ui.bundle_updated", { activeVersion: "2.4.0" }, 3),
    );
    expect(getVisibleUiBundleVersion(state)).toBe("2.4.0");
  });
});
