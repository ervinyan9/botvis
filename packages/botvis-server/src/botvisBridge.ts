// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import type {
  BotvisBridgeAction,
  BotvisBridgeRequestMessage,
  BotvisBridgeResponseMessage,
  BotvisBridgeValidationResult,
  BotvisCapabilityCode,
} from "@botvis/contracts";

export const BOTVIS_BRIDGE_ALLOWED_ACTIONS: ReadonlySet<BotvisBridgeAction> =
  new Set<BotvisBridgeAction>([
    "capability.estimate",
    "capability.invoke",
    "mcp.list_tools",
    "mcp.call_tool",
    "send_to_ai",
  ]);

const FORBIDDEN_ACTION_PATTERN =
  /(?:token|auth|secret|vault|keychain|credential|password|cookie|session|filesystem|\bfs\b|read_file|write_file|delete_file|exec|shell|spawn|env\b|system\.|admin\.)/i;

const SENSITIVE_KEY_PATTERN =
  /(?:^|_|-)(?:token|accessToken|refreshToken|apiKey|api_key|secret|secretValue|password|passwd|passcode|authorization|cookie|set-cookie|databaseUrl|database_url|mcpToken|mcp_token|privateKey|private_key|credential|sessionToken)(?:$|_|-)/i;

const DEFAULT_ESTIMATED_CREDITS: Readonly<Record<string, number>> = {
  "image.generate": 12,
  "video.generate": 45,
  "video.parse": 4,
  "audio.vocal_separate": 8,
  "model.standard": 2,
};

function payloadContainsForbiddenPrivilege(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || value === undefined) return null;
  if (typeof value === "string") {
    if (/secret:\/\//i.test(value)) {
      return "Secret Vault references (secret://) are forbidden in botvisBridge payloads.";
    }
    if (/(?:^|\s)(?:\/etc\/|\/Users\/|~\/\.botvis|botvis\.db|vault\.json)/i.test(value)) {
      return "Arbitrary filesystem path access is forbidden in botvisBridge payloads.";
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = payloadContainsForbiddenPrivilege(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        /^(?:secretKey|secretRef|vaultKey|authToken|accessToken|refreshToken|fsPath|filePath|shellCommand|execCommand|envVar)$/i.test(
          k,
        )
      ) {
        return `Forbidden privilege key "${k}" in botvisBridge payload.`;
      }
      const hit = payloadContainsForbiddenPrivilege(v, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

/** Validates controlled sandbox `botvisBridge` requests (whitelist-only, same-system, zero token/secret/fs access). */
export function validateBotvisBridgeRequest(input: {
  readonly data: unknown;
  readonly expectedAppSlug: string;
  readonly eventOrigin?: string | undefined;
  readonly expectedOrigin?: string | undefined;
}): BotvisBridgeValidationResult {
  if (
    input.expectedOrigin !== undefined &&
    (!input.eventOrigin || input.eventOrigin !== input.expectedOrigin)
  ) {
    return {
      allowed: false,
      code: "invalid_origin",
      reason: `Origin mismatch: expected "${input.expectedOrigin}", got "${input.eventOrigin ?? ""}"`,
    };
  }

  if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) {
    return {
      allowed: false,
      code: "invalid_format",
      reason: "Bridge message must be an object.",
    };
  }
  const rec = input.data as Record<string, unknown>;
  if (rec.type !== "botvis:bridge-request") {
    return {
      allowed: false,
      code: "invalid_format",
      reason: `Unsupported bridge message type "${String(rec.type ?? "")}".`,
    };
  }
  const requestId = typeof rec.requestId === "string" ? rec.requestId.trim() : "";
  const appSlug = typeof rec.appSlug === "string" ? rec.appSlug.trim() : "";
  const rawAction = typeof rec.action === "string" ? rec.action.trim() : "";
  if (!requestId || !appSlug || !rawAction) {
    return {
      allowed: false,
      code: "invalid_format",
      reason: "Fields 'requestId', 'appSlug', and 'action' are required.",
    };
  }
  if (appSlug !== input.expectedAppSlug) {
    return {
      allowed: false,
      code: "app_slug_mismatch",
      reason: `Bridge appSlug "${appSlug}" does not match mounted system "${input.expectedAppSlug}".`,
    };
  }
  if (FORBIDDEN_ACTION_PATTERN.test(rawAction)) {
    return {
      allowed: false,
      code: "forbidden_privilege",
      reason: `Action "${rawAction}" violates botvisBridge sandbox boundaries (tokens, secrets, and filesystem access are strictly forbidden).`,
    };
  }
  if (!BOTVIS_BRIDGE_ALLOWED_ACTIONS.has(rawAction as BotvisBridgeAction)) {
    return {
      allowed: false,
      code: "action_not_whitelisted",
      reason: `Action "${rawAction}" is not in the botvisBridge whitelist.`,
    };
  }

  const payload =
    rec.payload && typeof rec.payload === "object" && !Array.isArray(rec.payload)
      ? (rec.payload as Record<string, unknown>)
      : {};

  const forbiddenPayloadReason = payloadContainsForbiddenPrivilege(payload);
  if (forbiddenPayloadReason) {
    return {
      allowed: false,
      code: "forbidden_privilege",
      reason: forbiddenPayloadReason,
    };
  }

  // Enforce strict same-system scoping for MCP tool calls (no unauthorized cross-system calls)
  if (rawAction === "mcp.call_tool" || rawAction === "mcp.list_tools") {
    const requestedAppSlug =
      typeof payload.appSlug === "string" && payload.appSlug.trim()
        ? payload.appSlug.trim()
        : appSlug;
    if (requestedAppSlug !== input.expectedAppSlug) {
      return {
        allowed: false,
        code: "cross_system_denied",
        reason: `Cross-system MCP access to "${requestedAppSlug}" is denied from mounted system "${input.expectedAppSlug}".`,
      };
    }
    const toolName = typeof payload.toolName === "string" ? payload.toolName.trim() : "";
    if (toolName.startsWith("app_")) {
      const prefix = `app_${input.expectedAppSlug.replace(/-/g, "_")}__`;
      if (!toolName.startsWith(prefix)) {
        return {
          allowed: false,
          code: "cross_system_denied",
          reason: `Cross-system qualified tool "${toolName}" is denied from mounted system "${input.expectedAppSlug}".`,
        };
      }
    }
  }

  const request: BotvisBridgeRequestMessage = {
    type: "botvis:bridge-request",
    requestId,
    appSlug,
    action: rawAction as BotvisBridgeAction,
    payload,
  };
  return { allowed: true, request };
}

/**
 * Recursively strips any token/secret/password/credential fields from a response
 * before returning it to a sandboxed iframe via postMessage or bridge HTTP API.
 */
export function sanitizeBotvisBridgeData(value: unknown, depth = 0): unknown {
  if (depth > 10 || value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (/^(?:Bearer\s+|bvmcp_|sk-|bv_live_|secret:\/\/)/i.test(value.trim())) {
      return "[REDACTED]";
    }
    return value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeBotvisBridgeData(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      continue;
    }
    out[k] = sanitizeBotvisBridgeData(v, depth + 1);
  }
  return out;
}

export function estimateBotvisCapabilityCredits(input: {
  readonly capability: BotvisCapabilityCode | string;
  readonly resolution?: string | undefined;
  readonly duration?: number | undefined;
  readonly count?: number | undefined;
}): {
  readonly capability: string;
  readonly estimatedCredits: number;
  readonly breakdown: string;
} {
  const base = DEFAULT_ESTIMATED_CREDITS[input.capability] ?? 5;
  let multiplier = 1;
  if (input.resolution && /4k|2048|1536|1080p/i.test(input.resolution)) {
    multiplier *= 1.5;
  }
  if (
    input.capability === "video.generate" &&
    typeof input.duration === "number" &&
    input.duration > 5
  ) {
    multiplier *= Math.max(1, input.duration / 5);
  }
  const count = Math.max(1, Math.min(8, Math.trunc(input.count ?? 1)));
  const estimatedCredits = Math.max(1, Math.round(base * multiplier * count));
  const breakdown = `${input.capability} × ${count}${input.resolution ? ` (${input.resolution})` : ""}${input.duration ? ` · ${input.duration}s` : ""}`;
  return {
    capability: input.capability,
    estimatedCredits,
    breakdown,
  };
}

export function buildBotvisBridgeResponse(input: {
  readonly requestId: string;
  readonly appSlug: string;
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: string | undefined;
  readonly code?: string | undefined;
}): BotvisBridgeResponseMessage {
  return {
    type: "botvis:bridge-response",
    requestId: input.requestId,
    appSlug: input.appSlug,
    ok: input.ok,
    ...(input.data !== undefined ? { data: sanitizeBotvisBridgeData(input.data) } : {}),
    ...(input.error ? { error: input.error } : {}),
    ...(input.code ? { code: input.code } : {}),
  };
}
