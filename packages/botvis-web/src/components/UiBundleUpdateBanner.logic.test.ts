import type { DomainEvent } from "@botvis/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  canAutoReloadFrontendVersion,
  consumePendingFrontendUpdateAnnouncement,
  dismissUiBundleBanner,
  formatFrontendUpdateVersionLabel,
  FRONTEND_HOT_UPDATE_ANNOUNCE_WINDOW_MS,
  FRONTEND_HOT_UPDATE_LOOP_GUARD_MS,
  getVisibleUiBundleVersion,
  INITIAL_UI_BUNDLE_BANNER_STATE,
  isFrontendHotReloadInProgress,
  markFrontendHotReloadInProgress,
  recordFrontendAutoReload,
  reduceUiBundleBannerEvent,
  resolveDesktopWebOtaUpdateVersion,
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

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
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

describe("frontend hot-update auto-reload & announcement logic", () => {
  it("detects newer desktop Web OTA versions and suppresses reload while native install runs", () => {
    expect(
      resolveDesktopWebOtaUpdateVersion({
        state: { webOtaVersion: "1.2.1", installing: false },
        loadedWebBundleVersion: null,
      }),
    ).toBe("1.2.1");

    expect(
      resolveDesktopWebOtaUpdateVersion({
        state: { webOtaVersion: "1.2.1", installing: false },
        loadedWebBundleVersion: "1.2.1",
      }),
    ).toBeNull();

    expect(
      resolveDesktopWebOtaUpdateVersion({
        state: { webOtaVersion: "1.2.2", installing: false },
        loadedWebBundleVersion: "1.2.1",
      }),
    ).toBe("1.2.2");

    // Do not interrupt a native shell update currently installing/restarting.
    expect(
      resolveDesktopWebOtaUpdateVersion({
        state: { webOtaVersion: "1.2.2", installing: true },
        loadedWebBundleVersion: "1.2.1",
      }),
    ).toBeNull();
  });

  it("prevents reload loops for the same version and consumes the post-reload toast once", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    expect(canAutoReloadFrontendVersion("1.2.1", t0, storage)).toBe(true);
    recordFrontendAutoReload("1.2.1", t0, storage);

    // Immediately after reload: announcement is consumed once, while loop guard stays active.
    expect(consumePendingFrontendUpdateAnnouncement(t0 + 2_000, storage)).toEqual({
      version: "1.2.1",
    });
    expect(consumePendingFrontendUpdateAnnouncement(t0 + 3_000, storage)).toBeNull();

    // Same version stays blocked inside the loop-guard window; newer version is allowed immediately.
    expect(canAutoReloadFrontendVersion("1.2.1", t0 + 10_000, storage)).toBe(false);
    expect(canAutoReloadFrontendVersion("1.2.2", t0 + 10_000, storage)).toBe(true);
    expect(
      canAutoReloadFrontendVersion("1.2.1", t0 + FRONTEND_HOT_UPDATE_LOOP_GUARD_MS, storage),
    ).toBe(true);
  });

  it("ignores stale post-reload announcements past the announcement window", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;
    recordFrontendAutoReload("1.2.1", t0, storage);

    expect(
      consumePendingFrontendUpdateAnnouncement(
        t0 + FRONTEND_HOT_UPDATE_ANNOUNCE_WINDOW_MS + 1,
        storage,
      ),
    ).toBeNull();
  });

  it("formats version labels and tracks hot-reload beforeunload bypass state", () => {
    expect(formatFrontendUpdateVersionLabel("1.2.1")).toBe("v1.2.1");
    expect(formatFrontendUpdateVersionLabel("v1.2.1")).toBe("v1.2.1");
    expect(formatFrontendUpdateVersionLabel("  ")).toBe("");

    markFrontendHotReloadInProgress(false);
    expect(isFrontendHotReloadInProgress()).toBe(false);
    markFrontendHotReloadInProgress(true);
    expect(isFrontendHotReloadInProgress()).toBe(true);
    markFrontendHotReloadInProgress(false);
  });
});
