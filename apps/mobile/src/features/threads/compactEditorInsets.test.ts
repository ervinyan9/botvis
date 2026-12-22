import { describe, expect, it } from "vite-plus/test";

import {
  compactEditorInsets,
  estimateWrappedComposerContentHeight,
  resolveCompactComposerHeight,
} from "./compactEditorInsets";

describe("compact editor insets", () => {
  it("keeps the measured slot position in left-to-right layouts", () => {
    expect(compactEditorInsets({ slotX: 48, slotWidth: 200, rowWidth: 360, isRTL: false })).toEqual(
      { left: 52, right: 116 },
    );
  });

  it("swaps the insets in right-to-left layouts so the editor stays over its slot", () => {
    expect(compactEditorInsets({ slotX: 112, slotWidth: 200, rowWidth: 360, isRTL: true })).toEqual(
      { left: 52, right: 116 },
    );
  });

  it("expands composer height up to 8 lines on portrait screens and resets immediately when cleared", () => {
    const base = {
      fontSize: 16,
      lineHeight: 22,
      inset: 6,
      minimumHeight: 36,
      availableWidth: 320,
      windowHeight: 900,
    };

    const empty = resolveCompactComposerHeight({
      ...base,
      value: "",
      measuredContentHeight: 140,
    });
    expect(empty.height).toBe(36);
    expect(empty.effectiveContentHeight).toBe(0);
    expect(empty.maxContentHeight).toBe(176);

    const sixLines = resolveCompactComposerHeight({
      ...base,
      value: "line1\nline2\nline3\nline4\nline5\nline6",
      measuredContentHeight: 44,
    });
    expect(sixLines.height).toBe(6 * 22 + 12);

    const twelveLines = resolveCompactComposerHeight({
      ...base,
      value: Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n"),
      measuredContentHeight: 264,
    });
    expect(twelveLines.height).toBe(8 * 22 + 12);
  });

  it("clamps max composer height to viewport ratio on short/landscape screens while estimating CJK wrapping", () => {
    const landscape = resolveCompactComposerHeight({
      value: "一二三四五六七八九十".repeat(12),
      fontSize: 16,
      lineHeight: 22,
      inset: 6,
      minimumHeight: 36,
      measuredContentHeight: 22,
      availableWidth: 300,
      windowHeight: 400,
    });
    expect(landscape.maxContentHeight).toBe(104);
    expect(landscape.height).toBe(104 + 12);

    expect(
      estimateWrappedComposerContentHeight({
        value: "短句",
        fontSize: 16,
        lineHeight: 22,
        availableWidth: 300,
      }),
    ).toBe(0);
  });
});
