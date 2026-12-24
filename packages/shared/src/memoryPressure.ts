import type { HostResourcesSnapshot } from "@t3tools/contracts";

export type MemorySample = Pick<HostResourcesSnapshot, "availableMemoryBytes" | "totalMemoryBytes">;
export type MemoryPressure = "normal" | "low" | "critical";

// Bound the thresholds in bytes: a large host can have a low free percentage and ample headroom.
// Leave a wider margin on recovery to avoid repeatedly discarding and refilling warm caches.
export function memoryPressure(
  sample: MemorySample,
  previous: MemoryPressure = "normal",
): MemoryPressure {
  const { availableMemoryBytes: free, totalMemoryBytes: total } = sample;
  if (!(total > 0 && free >= 0 && free <= total) || !Number.isFinite(total)) return "normal";
  const MiB = 1024 ** 2;
  const critical = Math.min(768 * MiB, Math.max(256 * MiB, total * 0.05));
  const low = Math.min(1536 * MiB, Math.max(512 * MiB, total * 0.1));
  if (free <= critical || (previous === "critical" && free < critical * 1.5)) return "critical";
  if (free <= low || (previous !== "normal" && free < low * 1.25)) return "low";
  return "normal";
}
