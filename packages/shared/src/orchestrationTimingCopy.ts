import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

const MSG_MS = msg("{ms}ms");
const MSG_SECONDS = msg("{seconds}s");
const MSG_MINUTES_SECONDS = msg("{minutes}m {seconds}s");
const MSG_HOURS_MINUTES_SECONDS = msg("{hours}h {minutes}m {seconds}s");
const MSG_HOURS_SECONDS = msg("{hours}h {seconds}s");
const MSG_HOURS = msg("{hours}h");

/** @public */
export function formatDuration(durationMs: number, resolve: MFunctionType = mFallback): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return resolve(MSG_MS, { ms: 0 });
  if (durationMs < 1_000) {
    return resolve(MSG_MS, { ms: Math.max(1, Math.round(durationMs)) });
  }
  if (durationMs < 10_000) {
    return resolve(MSG_SECONDS, { seconds: Math.round(durationMs / 100) / 10 });
  }
  const totalSeconds = Math.round(durationMs / 1_000);
  // Choose the unit after rounding so 59.5 seconds never renders as "60s".
  if (totalSeconds < 60) return resolve(MSG_SECONDS, { seconds: totalSeconds });
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (hours === 0) return resolve(MSG_MINUTES_SECONDS, { minutes, seconds });
  if (minutes > 0) {
    return resolve(MSG_HOURS_MINUTES_SECONDS, { hours, minutes, seconds });
  }
  return seconds > 0
    ? resolve(MSG_HOURS_SECONDS, { hours, seconds })
    : resolve(MSG_HOURS, { hours });
}
