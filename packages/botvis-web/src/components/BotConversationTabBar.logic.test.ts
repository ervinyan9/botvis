import { describe, expect, it } from "vite-plus/test";

import {
  computeTabStripOverflow,
  resolveHorizontalWheelDelta,
} from "./BotConversationTabBar.logic.ts";

describe("BotConversationTabBar.logic", () => {
  it("reports no overflow when content fits within epsilon", () => {
    expect(computeTabStripOverflow({ scrollLeft: 0, scrollWidth: 400, clientWidth: 400 })).toEqual({
      canScrollLeft: false,
      canScrollRight: false,
      isOverflowing: false,
    });
    expect(computeTabStripOverflow({ scrollLeft: 0, scrollWidth: 402, clientWidth: 400 })).toEqual({
      canScrollLeft: false,
      canScrollRight: false,
      isOverflowing: false,
    });
    // The overflow menu itself must not keep the strip overflowing after a resize.
    expect(
      computeTabStripOverflow({
        scrollLeft: 0,
        scrollWidth: 400,
        clientWidth: 378,
        availableWidth: 410,
      }),
    ).toEqual({ canScrollLeft: false, canScrollRight: false, isOverflowing: false });
  });

  it("tracks left, middle, and right overflow edges", () => {
    expect(computeTabStripOverflow({ scrollLeft: 0, scrollWidth: 700, clientWidth: 400 })).toEqual({
      canScrollLeft: false,
      canScrollRight: true,
      isOverflowing: true,
    });

    expect(
      computeTabStripOverflow({ scrollLeft: 120, scrollWidth: 700, clientWidth: 400 }),
    ).toEqual({
      canScrollLeft: true,
      canScrollRight: true,
      isOverflowing: true,
    });

    expect(
      computeTabStripOverflow({ scrollLeft: 299, scrollWidth: 700, clientWidth: 400 }),
    ).toEqual({
      canScrollLeft: true,
      canScrollRight: false,
      isOverflowing: true,
    });
  });

  it("maps dominant vertical wheel motion to horizontal scroll and preserves trackpad horizontal motion", () => {
    expect(resolveHorizontalWheelDelta({ deltaX: 0, deltaY: 48 })).toBe(48);
    expect(resolveHorizontalWheelDelta({ deltaX: 4, deltaY: -36 })).toBe(-36);
    expect(resolveHorizontalWheelDelta({ deltaX: 40, deltaY: 12 })).toBeNull();
    expect(resolveHorizontalWheelDelta({ deltaX: 0, deltaY: 0 })).toBeNull();
  });
});
