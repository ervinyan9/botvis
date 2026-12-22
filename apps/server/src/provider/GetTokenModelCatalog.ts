import type { CustomEndpointModelFilter, GetTokenModelPreviewItem } from "@t3tools/contracts";
import { formatCodexModelName, formatModelSlugName } from "@t3tools/shared/model";

export interface ParsedGetTokenChannelModel {
  readonly slug: string;
  readonly baseModel: string;
  readonly name: string;
  readonly channel?: string | undefined;
  readonly routeKey?: string | undefined;
  readonly isDefaultChannel: boolean;
  readonly platform: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function stripModelChannelPrefix(slug: string): string {
  const trimmed = slug.trim();
  const slashIndex = trimmed.lastIndexOf("/");
  return slashIndex >= 0 ? trimmed.slice(slashIndex + 1).trim() : trimmed;
}

export function isClaudeModelSlug(slug: string, platform?: string | undefined): boolean {
  const normalizedPlatform = platform?.trim().toLowerCase();
  if (normalizedPlatform === "anthropic") {
    return true;
  }
  const baseModel = stripModelChannelPrefix(slug);
  return /^claude(?:[-_.\s]|$)/i.test(baseModel);
}

export function matchesCustomEndpointModelFilter(
  slug: string,
  filter: CustomEndpointModelFilter | undefined,
  platform?: string | undefined,
): boolean {
  if (!filter || filter === "all") return true;
  const isClaude = isClaudeModelSlug(slug, platform);
  return filter === "claude-only" ? isClaude : !isClaude;
}

export function formatRelayBaseModelName(baseModel: string): string {
  return /^gpt-\d/i.test(baseModel)
    ? formatCodexModelName(baseModel)
    : formatModelSlugName(baseModel);
}

export function resolveGetTokenModelChannelsUrl(baseUrl: string | undefined): string | undefined {
  const trimmed = nonEmptyString(baseUrl);
  if (!trimmed) return undefined;
  const parsed = URL.parse(trimmed);
  if (!parsed || !/^https?:$/.test(parsed.protocol)) return undefined;
  const url = new URL(parsed.toString());
  const normalizedPath = url.pathname.replace(/\/+$/, "").replace(/\/v\d+$/i, "");
  url.pathname = `${normalizedPath}/v1/model-channels`;
  url.search = "?include_stats=false";
  url.hash = "";
  return url.toString();
}

function extractModelChannelItems(payload: unknown): ReadonlyArray<unknown> | undefined {
  if (!isRecord(payload)) return undefined;
  if (Array.isArray(payload.items)) return payload.items;
  if (isRecord(payload.data) && Array.isArray(payload.data.items)) {
    return payload.data.items;
  }
  return undefined;
}

/**
 * Parses GetToken `/v1/model-channels` or `/api/desktop/model-channels` payloads.
 * Default channels keep the bare model slug (without channel prefix); non-default channels keep
 * `route_key/model` while deduplicating both duplicate slugs and any non-default row that matches
 * an already-emitted default channel route for the same model.
 */
export function parseGetTokenModelChannelsPayload(
  payload: unknown,
): ReadonlyArray<ParsedGetTokenChannelModel> | undefined {
  const rawItems = extractModelChannelItems(payload);
  if (!rawItems) return undefined;

  interface NormalizedRow {
    readonly model: string;
    readonly routeKey: string | undefined;
    readonly routedModel: string;
    readonly channel: string | undefined;
    readonly platform: string;
    readonly isDefault: boolean;
  }

  const rows: NormalizedRow[] = [];
  for (const item of rawItems) {
    if (!isRecord(item)) continue;
    const model = nonEmptyString(item.model) ?? nonEmptyString(item.id);
    if (!model) continue;
    const routeKey = nonEmptyString(item.route_key);
    const routedModel =
      nonEmptyString(item.routed_model) ?? (routeKey ? `${routeKey}/${model}` : model);
    const channel = nonEmptyString(item.channel);
    const platform = nonEmptyString(item.platform)?.toLowerCase() ?? "";
    const isDefault = item.default === true || routeKey === undefined;
    rows.push({
      model,
      routeKey,
      routedModel,
      channel,
      platform,
      isDefault,
    });
  }

  if (rows.length === 0) return undefined;

  const result: ParsedGetTokenChannelModel[] = [];
  const seenSlugs = new Set<string>();
  const defaultRouteKeysByModel = new Map<string, Set<string>>();

  // Pass 1: default channels first using bare model slugs (no channel prefix).
  for (const row of rows) {
    if (!row.isDefault) continue;
    const modelKey = row.model.toLowerCase();
    if (row.routeKey) {
      let routeSet = defaultRouteKeysByModel.get(modelKey);
      if (!routeSet) {
        routeSet = new Set<string>();
        defaultRouteKeysByModel.set(modelKey, routeSet);
      }
      routeSet.add(row.routeKey.toLowerCase());
    }
    if (seenSlugs.has(modelKey)) continue;
    seenSlugs.add(modelKey);
    result.push({
      slug: row.model,
      baseModel: row.model,
      name: formatRelayBaseModelName(row.model),
      ...(row.channel ? { channel: row.channel } : {}),
      ...(row.routeKey ? { routeKey: row.routeKey } : {}),
      isDefaultChannel: true,
      platform: row.platform,
    });
  }

  // Pass 2: non-default channels keep `route_key/model` without duplicating default routes.
  for (const row of rows) {
    if (row.isDefault || !row.routeKey) continue;
    const modelKey = row.model.toLowerCase();
    if (defaultRouteKeysByModel.get(modelKey)?.has(row.routeKey.toLowerCase())) {
      continue;
    }
    const slug = row.routedModel;
    const slugKey = slug.toLowerCase();
    if (seenSlugs.has(slugKey)) continue;
    seenSlugs.add(slugKey);
    const baseName = formatRelayBaseModelName(row.model);
    const channelLabel = row.channel ?? row.routeKey;
    result.push({
      slug,
      baseModel: row.model,
      name: `${baseName} · ${channelLabel}`,
      ...(row.channel ? { channel: row.channel } : {}),
      routeKey: row.routeKey,
      isDefaultChannel: false,
      platform: row.platform,
    });
  }

  return result.length > 0 ? result : undefined;
}

export function splitGetTokenModelsForProviders(
  models: ReadonlyArray<ParsedGetTokenChannelModel>,
): {
  readonly codexModels: ReadonlyArray<GetTokenModelPreviewItem>;
  readonly claudeModels: ReadonlyArray<GetTokenModelPreviewItem>;
} {
  const codexModels: GetTokenModelPreviewItem[] = [];
  const claudeModels: GetTokenModelPreviewItem[] = [];

  for (const model of models) {
    const preview: GetTokenModelPreviewItem = {
      slug: model.slug,
      name: model.name,
      ...(model.channel ? { channel: model.channel } : {}),
      isDefaultChannel: model.isDefaultChannel,
      platform: model.platform,
    };
    if (isClaudeModelSlug(model.slug, model.platform)) {
      claudeModels.push(preview);
    } else {
      codexModels.push(preview);
    }
  }

  return { codexModels, claudeModels };
}
