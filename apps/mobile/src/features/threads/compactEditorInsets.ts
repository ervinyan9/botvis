const COMPACT_EDITOR_SLOT_INSET = 4;
const COMPOSER_MIN_MAX_LINES = 4;
const COMPOSER_DEFAULT_MAX_LINES = 8;
const COMPOSER_VIEWPORT_HEIGHT_RATIO = 0.26;

/**
 * Places the floating editor over its slot. Layout x is measured from the left,
 * but React Native swaps left and right styles in RTL, so the insets trade places.
 */
export function compactEditorInsets(input: {
  readonly slotX: number;
  readonly slotWidth: number;
  readonly rowWidth: number;
  readonly isRTL: boolean;
}): { left: number; right: number } {
  "worklet";
  const fromLeft = input.slotX + COMPACT_EDITOR_SLOT_INSET;
  const fromRight = input.rowWidth - input.slotX - input.slotWidth + COMPACT_EDITOR_SLOT_INSET;
  return input.isRTL ? { left: fromRight, right: fromLeft } : { left: fromLeft, right: fromRight };
}

function isWideCharacterCode(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  );
}

/**
 * Conservative visual height estimate for multiline/long wrapped input so the
 * composer grows smoothly up to the adaptive ceiling even on older native shells
 * whose content-size events lag or cap at 4 lines.
 */
export function estimateWrappedComposerContentHeight(input: {
  readonly value: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly availableWidth: number;
}): number {
  if (input.value.length === 0 || input.lineHeight <= 0) return 0;
  const paragraphs = input.value.split(/\r\n|\r|\n/);
  const effectiveWidth = input.availableWidth > 0 ? input.availableWidth : 0;
  let totalLines = 0;
  for (const paragraph of paragraphs) {
    if (paragraph.length === 0 || effectiveWidth <= 0) {
      totalLines += 1;
      continue;
    }
    let width = 0;
    for (let index = 0; index < paragraph.length; index += 1) {
      const code = paragraph.charCodeAt(index);
      width += isWideCharacterCode(code) ? input.fontSize * 0.96 : input.fontSize * 0.52;
    }
    totalLines += Math.max(1, Math.ceil(width / effectiveWidth));
  }
  return totalLines <= 1 ? 0 : totalLines * input.lineHeight;
}

export function resolveCompactComposerHeight(input: {
  readonly value: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly inset: number;
  readonly minimumHeight: number;
  readonly measuredContentHeight: number;
  readonly availableWidth: number;
  readonly windowHeight: number;
}): {
  readonly height: number;
  readonly maxContentHeight: number;
  readonly effectiveContentHeight: number;
} {
  const minCap = input.lineHeight * COMPOSER_MIN_MAX_LINES;
  const defaultCap = input.lineHeight * COMPOSER_DEFAULT_MAX_LINES;
  const viewportCap =
    input.windowHeight > 0
      ? Math.floor(input.windowHeight * COMPOSER_VIEWPORT_HEIGHT_RATIO)
      : defaultCap;
  const maxContentHeight = Math.max(minCap, Math.min(defaultCap, viewportCap));

  if (input.value.length === 0) {
    return {
      height: input.minimumHeight,
      maxContentHeight,
      effectiveContentHeight: 0,
    };
  }

  const estimatedHeight = estimateWrappedComposerContentHeight({
    value: input.value,
    fontSize: input.fontSize,
    lineHeight: input.lineHeight,
    availableWidth: input.availableWidth,
  });
  const effectiveContentHeight = Math.max(input.measuredContentHeight, estimatedHeight);
  const height = Math.max(
    input.minimumHeight,
    Math.min(maxContentHeight + 2 * input.inset, effectiveContentHeight + 2 * input.inset),
  );
  return { height, maxContentHeight, effectiveContentHeight };
}
