import { describe, expect, it, vi } from "vite-plus/test";

const platform = vi.hoisted(() => ({ OS: "android" as "android" | "ios", Version: 34 }));

vi.mock("react-native", () => ({ Platform: platform }));
vi.mock("../../native/glass-header-options", () => ({
  GLASS_HEADER_OPTIONS: { headerShown: true },
}));

import { sheetRoute } from "./route-options";

describe("sheetRoute", () => {
  it("uses a single fixed detent on Android when androidDetent is set while keeping multi-detent on iOS", () => {
    platform.OS = "android";
    const androidOptions = sheetRoute({
      detent: 0.58,
      maxDetent: 0.86,
      androidDetent: 0.75,
      header: "none",
      android: "sheet",
    });
    expect(androidOptions.presentation).toBe("formSheet");
    expect(androidOptions.sheetAllowedDetents).toEqual([0.75]);

    platform.OS = "ios";
    const iosOptions = sheetRoute({
      detent: 0.58,
      maxDetent: 0.86,
      androidDetent: 0.75,
      header: "none",
      android: "sheet",
    });
    expect(iosOptions.presentation).toBe("formSheet");
    expect(iosOptions.sheetAllowedDetents).toEqual([0.58, 0.86]);
  });
});
