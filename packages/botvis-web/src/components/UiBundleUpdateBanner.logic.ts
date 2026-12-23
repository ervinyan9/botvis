import type { DomainEvent } from "@botvis/contracts";

export interface UiBundleBannerState {
  readonly availableVersion: string | null;
  readonly dismissedVersion: string | null;
}

export const INITIAL_UI_BUNDLE_BANNER_STATE: UiBundleBannerState = {
  availableVersion: null,
  dismissedVersion: null,
};

/**
 * Pure reducer that locks `ui.bundle_updated` versions into persistent state so
 * subsequent unrelated SSE events never overwrite or dismiss the update banner.
 */
export function reduceUiBundleBannerEvent(
  prev: UiBundleBannerState,
  event: DomainEvent | null,
): UiBundleBannerState {
  if (!event || event.type !== "ui.bundle_updated") {
    return prev;
  }
  const activeVersion =
    typeof event.payload.activeVersion === "string" && event.payload.activeVersion.trim().length > 0
      ? event.payload.activeVersion.trim()
      : null;
  if (!activeVersion || activeVersion === prev.availableVersion) {
    return prev;
  }
  return {
    availableVersion: activeVersion,
    dismissedVersion: prev.dismissedVersion === activeVersion ? prev.dismissedVersion : null,
  };
}

export function dismissUiBundleBanner(state: UiBundleBannerState): UiBundleBannerState {
  if (!state.availableVersion) return state;
  return {
    ...state,
    dismissedVersion: state.availableVersion,
  };
}

export function getVisibleUiBundleVersion(state: UiBundleBannerState): string | null {
  if (!state.availableVersion) return null;
  if (state.availableVersion === state.dismissedVersion) return null;
  return state.availableVersion;
}
