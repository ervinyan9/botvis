export interface TabStripOverflowState {
  readonly canScrollLeft: boolean;
  readonly canScrollRight: boolean;
  readonly isOverflowing: boolean;
}

const DEFAULT_OVERFLOW_EPSILON = 2;

export function computeTabStripOverflow(
  metrics: {
    readonly scrollLeft: number;
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly availableWidth?: number;
  },
  epsilon = DEFAULT_OVERFLOW_EPSILON,
): TabStripOverflowState {
  const maxScrollLeft = Math.max(0, metrics.scrollWidth - metrics.clientWidth);
  const isOverflowing =
    metrics.scrollWidth - (metrics.availableWidth ?? metrics.clientWidth) > epsilon;
  if (!isOverflowing) {
    return {
      canScrollLeft: false,
      canScrollRight: false,
      isOverflowing: false,
    };
  }
  const canScrollLeft = metrics.scrollLeft > epsilon;
  const canScrollRight = metrics.scrollLeft < maxScrollLeft - epsilon;
  return {
    canScrollLeft,
    canScrollRight,
    isOverflowing: true,
  };
}

/**
 * Converts vertical wheel input into horizontal scroll delta when hovering a
 * single-row tab strip, while letting native horizontal trackpad gestures pass through.
 */
export function resolveHorizontalWheelDelta(input: {
  readonly deltaX: number;
  readonly deltaY: number;
}): number | null {
  if (input.deltaY === 0) return null;
  if (Math.abs(input.deltaY) <= Math.abs(input.deltaX)) return null;
  return input.deltaY;
}
