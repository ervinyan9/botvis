import type { EmbeddedAppRefreshPayload, EmbeddedAppSendToAiPayload } from "@botvis/contracts";

export function parseEmbeddedAppSendToAiMessage(input: {
  readonly eventOrigin: string;
  readonly expectedOrigin: string;
  readonly data: unknown;
  readonly expectedAppSlug?: string | undefined;
}): EmbeddedAppSendToAiPayload | null {
  if (!input.eventOrigin || input.eventOrigin !== input.expectedOrigin) {
    return null;
  }
  if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) {
    return null;
  }
  const rec = input.data as Record<string, unknown>;
  if (rec.type !== "botvis:send-to-ai") return null;
  const appSlug = typeof rec.appSlug === "string" ? rec.appSlug.trim() : "";
  if (!appSlug) return null;
  if (input.expectedAppSlug && appSlug !== input.expectedAppSlug) return null;

  const records = Array.isArray(rec.records)
    ? rec.records.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === "object" && !Array.isArray(item),
      )
    : undefined;

  return {
    type: "botvis:send-to-ai",
    appSlug,
    ...(typeof rec.prompt === "string" && rec.prompt.trim() ? { prompt: rec.prompt.trim() } : {}),
    ...(typeof rec.summary === "string" && rec.summary.trim()
      ? { summary: rec.summary.trim() }
      : {}),
    ...(records ? { records } : {}),
    ...(typeof rec.autoSend === "boolean" ? { autoSend: rec.autoSend } : {}),
  };
}

export function formatEmbeddedAppSendToAiPrompt(
  payload: EmbeddedAppSendToAiPayload,
  isZh: boolean,
): string {
  const heading =
    payload.prompt ??
    payload.summary ??
    (isZh
      ? `请处理来自关联系统「${payload.appSlug}」的数据：`
      : `Please process the selected data from managed system "${payload.appSlug}":`);

  if (!payload.records || payload.records.length === 0) {
    return heading;
  }
  return `${heading}\n\`\`\`json\n${JSON.stringify(
    {
      appSlug: payload.appSlug,
      count: payload.records.length,
      records: payload.records,
    },
    null,
    2,
  )}\n\`\`\``;
}

export function buildEmbeddedAppRefreshMessage(
  appSlug: string,
  options?: {
    readonly toolName?: string | undefined;
    readonly reason?: string | undefined;
    readonly timestamp?: string | undefined;
  },
): EmbeddedAppRefreshPayload {
  return {
    type: "botvis:refresh-data",
    appSlug,
    ...(options?.toolName ? { toolName: options.toolName } : {}),
    ...(options?.reason ? { reason: options.reason } : {}),
    timestamp: options?.timestamp ?? new Date().toISOString(),
  };
}
