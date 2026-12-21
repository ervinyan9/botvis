import { describe, expect, it } from "vite-plus/test";

import {
  clampRecentSessionsHeight,
  computeRecentSessionsMaxHeight,
  DEFAULT_RECENT_SESSIONS_FALLBACK_MAX_HEIGHT,
  MIN_RECENT_SESSIONS_HEIGHT,
  MIN_SIDEBAR_BOT_LIST_HEIGHT,
} from "./RecentSessions.logic.ts";

describe("RecentSessions.logic", () => {
  it("reserves minimum scrollable space for the Bot list below when computing max height", () => {
    expect(
      computeRecentSessionsMaxHeight({
        sidebarHeight: 800,
        nonListFixedHeight: 220,
      }),
    ).toBe(800 - 220 - MIN_SIDEBAR_BOT_LIST_HEIGHT);

    // Never drops below minimum list height even on very short viewports.
    expect(
      computeRecentSessionsMaxHeight({
        sidebarHeight: 320,
        nonListFixedHeight: 260,
      }),
    ).toBe(MIN_RECENT_SESSIONS_HEIGHT);

    // Falls back cleanly when sidebar height is unavailable.
    expect(
      computeRecentSessionsMaxHeight({
        sidebarHeight: 0,
        nonListFixedHeight: 100,
      }),
    ).toBe(DEFAULT_RECENT_SESSIONS_FALLBACK_MAX_HEIGHT);
  });

  it("clamps dragged heights within the allowed range", () => {
    expect(clampRecentSessionsHeight(30, 400)).toBe(MIN_RECENT_SESSIONS_HEIGHT);
    expect(clampRecentSessionsHeight(650, 400)).toBe(400);
    expect(clampRecentSessionsHeight(248.6, 400)).toBe(249);
    expect(clampRecentSessionsHeight(Number.NaN, 400)).toBe(MIN_RECENT_SESSIONS_HEIGHT);
  });
});
