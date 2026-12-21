import { describe, expect, it, vi } from "vite-plus/test";

const platform = vi.hoisted(() => ({ OS: "android" as "android" | "ios", Version: 34 }));

vi.mock("react-native", () => ({ Platform: platform }));
vi.mock("../../native/glass-header-options", () => ({
  GLASS_HEADER_OPTIONS: { headerShown: true },
}));

import { sheetRoute } from "./route-options";

describe("sheetRoute", () => {
  it("uses a single fixed detent on both Android and iOS when maxDetent equals detent", () => {
    for (const os of ["android", "ios"] as const) {
      platform.OS = os;
      const options = sheetRoute({
        detent: 0.75,
        maxDetent: 0.75,
        header: "none",
        android: "sheet",
      });
      expect(options.presentation).toBe("formSheet");
      expect(options.sheetAllowedDetents).toEqual([0.75]);
    }
  });

  it("keeps two detents when maxDetent exceeds detent", () => {
    for (const os of ["android", "ios"] as const) {
      platform.OS = os;
      const options = sheetRoute({
        detent: 0.55,
        maxDetent: 0.7,
        header: "none",
        android: "sheet",
      });
      expect(options.presentation).toBe("formSheet");
      expect(options.sheetAllowedDetents).toEqual([0.55, 0.7]);
    }
  });
});
