import {
  BOTVIS_HTTP_ROUTES,
  type BotvisByokSlotConfig,
  type BotvisCapabilityChannelMode,
  type BotvisCapabilityCode,
  type CloudBotStorePublishInput,
  type CloudBotStoreUpdateInput,
} from "@botvis/contracts";
import type { HttpRouteContribution } from "../../../apps/server/src/extensionApi.ts";
import { ValidationError } from "./errors.ts";
import { defineBotvisRoute, jsonResponse, requireParam } from "./httpHelpers.ts";

export const BOTVIS_GATEWAY_ROUTES: ReadonlyArray<HttpRouteContribution> = [
  defineBotvisRoute("gateway.account.state", "GET", BOTVIS_HTTP_ROUTES.accountState, ({ cp }) => {
    return jsonResponse({ account: cp.gateway.getAccountState() });
  }),

  defineBotvisRoute(
    "gateway.account.oauth-start",
    "POST",
    BOTVIS_HTTP_ROUTES.accountOAuthStart,
    async (ctx) => {
      const body = ctx.readBody<{
        redirectUri?: string;
        useLoopbackServer?: boolean;
      }>();
      const result = await ctx.cp.gateway.startDesktopOAuth({
        redirectUri: typeof body.redirectUri === "string" ? body.redirectUri : undefined,
        useLoopbackServer:
          typeof body.useLoopbackServer === "boolean" ? body.useLoopbackServer : undefined,
      });
      return jsonResponse(result, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.account.oauth-complete",
    "POST",
    BOTVIS_HTTP_ROUTES.accountOAuthComplete,
    async (ctx) => {
      const body = ctx.readBody<{
        code?: string;
        state?: string;
        callbackUrl?: string;
        deviceName?: string;
      }>();
      const account = await ctx.cp.gateway.completeDesktopOAuth({
        code: typeof body.code === "string" ? body.code : undefined,
        state: typeof body.state === "string" ? body.state : undefined,
        callbackUrl: typeof body.callbackUrl === "string" ? body.callbackUrl : undefined,
        deviceName: typeof body.deviceName === "string" ? body.deviceName : undefined,
      });
      return jsonResponse({ account }, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.account.api-key-connect",
    "POST",
    BOTVIS_HTTP_ROUTES.accountApiKeyConnect,
    async (ctx) => {
      const body = ctx.readBody<{ apiKey?: string }>();
      if (typeof body.apiKey !== "string" || !body.apiKey.trim()) {
        throw new ValidationError("Field 'apiKey' is required");
      }
      const account = await ctx.cp.gateway.connectPersonalApiKey(body.apiKey);
      return jsonResponse({ account }, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.account.wallet-refresh",
    "POST",
    BOTVIS_HTTP_ROUTES.accountWalletRefresh,
    async (ctx) => {
      const account = await ctx.cp.gateway.refreshWallet();
      return jsonResponse({ account }, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.account.cli-credentials",
    "POST",
    BOTVIS_HTTP_ROUTES.accountCliCredentials,
    async (ctx) => {
      const body = ctx.readBody<{
        forceRotate?: boolean;
        deviceName?: string;
      }>();
      const credentials = await ctx.cp.gateway.provisionCliCredentials({
        forceRotate: typeof body.forceRotate === "boolean" ? body.forceRotate : undefined,
        deviceName: typeof body.deviceName === "string" ? body.deviceName : undefined,
      });
      return jsonResponse({ credentials }, 200);
    },
  ),

  defineBotvisRoute("gateway.account.logout", "POST", BOTVIS_HTTP_ROUTES.accountLogout, (ctx) => {
    const account = ctx.cp.gateway.logout();
    return jsonResponse({ account }, 200);
  }),

  defineBotvisRoute(
    "gateway.capabilities.catalog",
    "GET",
    BOTVIS_HTTP_ROUTES.capabilitiesCatalog,
    async (ctx) => {
      const catalog = await ctx.cp.gateway.fetchCapabilitiesCatalog();
      const config = ctx.cp.gateway.getCapabilitiesConfig();
      return jsonResponse({ catalog, config }, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.capabilities.config.get",
    "GET",
    BOTVIS_HTTP_ROUTES.capabilitiesConfig,
    (ctx) => {
      return jsonResponse({ config: ctx.cp.gateway.getCapabilitiesConfig() }, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.capabilities.config.put",
    "PUT",
    BOTVIS_HTTP_ROUTES.capabilitiesConfig,
    (ctx) => {
      const body = ctx.readBody<{
        capability?: BotvisCapabilityCode;
        mode?: BotvisCapabilityChannelMode;
        gatewayModel?: string | null;
        gatewayResolution?: string | null;
        gatewayDuration?: number | null;
        byok?: Partial<BotvisByokSlotConfig> & {
          apiKey?: string;
          clearApiKey?: boolean;
        };
      }>();
      if (!body.capability) {
        throw new ValidationError("Field 'capability' is required");
      }
      const config = ctx.cp.gateway.updateCapabilitySlotConfig({
        capability: body.capability,
        mode: body.mode,
        gatewayModel: body.gatewayModel,
        gatewayResolution: body.gatewayResolution,
        gatewayDuration: body.gatewayDuration,
        byok: body.byok,
      });
      return jsonResponse({ config }, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.capabilities.invoke",
    "POST",
    BOTVIS_HTTP_ROUTES.capabilitiesInvoke,
    async (ctx) => {
      const body = ctx.readBody<{
        capability?: BotvisCapabilityCode;
        modeOverride?: BotvisCapabilityChannelMode;
        model?: string;
        resolution?: string;
        duration?: number;
        params?: Record<string, unknown>;
        idempotencyKey?: string;
        botId?: string | null;
        conversationId?: string | null;
        messageId?: string | null;
        runId?: string | null;
        parentAssetId?: string | null;
        autoRegisterAsset?: boolean;
      }>();
      if (!body.capability) {
        throw new ValidationError("Field 'capability' is required");
      }
      const result = await ctx.cp.gateway.invokeCapability({
        capability: body.capability,
        modeOverride: body.modeOverride,
        model: body.model,
        resolution: body.resolution,
        duration: body.duration,
        params: body.params,
        idempotencyKey: body.idempotencyKey ?? ctx.idempotencyKey ?? undefined,
        botId: body.botId ?? null,
        conversationId: body.conversationId ?? null,
        messageId: body.messageId ?? null,
        runId: body.runId ?? null,
        parentAssetId: body.parentAssetId ?? null,
        autoRegisterAsset: body.autoRegisterAsset,
      });
      return jsonResponse(result, 200);
    },
  ),

  // Cloud Bot Store routes
  defineBotvisRoute(
    "gateway.bot-store.list",
    "GET",
    BOTVIS_HTTP_ROUTES.botStoreCloudListings,
    async ({ cp, query }) => {
      const result = await cp.gateway.listCloudBotStoreListings({
        query: query.get("query") || undefined,
        category: query.get("category") || undefined,
        limit: query.get("limit") ? Number(query.get("limit")) : undefined,
      });
      return jsonResponse(result, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.bot-store.detail",
    "GET",
    BOTVIS_HTTP_ROUTES.botStoreCloudListingById,
    async (ctx) => {
      const slugOrId = requireParam(ctx.params, "slugOrId");
      const result = await ctx.cp.gateway.getCloudBotStoreListing(slugOrId);
      return jsonResponse(result, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.bot-store.publish",
    "POST",
    BOTVIS_HTTP_ROUTES.botStoreCloudPublish,
    async (ctx) => {
      const body = ctx.readBody() as Partial<CloudBotStorePublishInput>;
      if (!body.botId?.trim()) {
        throw new ValidationError("Field 'botId' is required");
      }
      const result = await ctx.cp.gateway.publishBotToCloudStore({
        botId: body.botId.trim(),
        slug: body.slug,
        name: body.name,
        customRoleLabel: body.customRoleLabel,
        category: body.category,
        description: body.description,
        overview: body.overview,
        version: body.version,
        changelog: body.changelog,
        highlights: body.highlights,
        linkedCapabilities: body.linkedCapabilities,
      });
      return jsonResponse(result, 201);
    },
  ),

  defineBotvisRoute(
    "gateway.bot-store.update",
    "PUT",
    BOTVIS_HTTP_ROUTES.botStoreCloudListingById,
    async (ctx) => {
      const slugOrId = requireParam(ctx.params, "slugOrId");
      const body = ctx.readBody() as CloudBotStoreUpdateInput;
      const result = await ctx.cp.gateway.updateCloudBotStoreListing(slugOrId, body);
      return jsonResponse(result, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.bot-store.delete",
    "DELETE",
    BOTVIS_HTTP_ROUTES.botStoreCloudListingById,
    async (ctx) => {
      const slugOrId = requireParam(ctx.params, "slugOrId");
      const result = await ctx.cp.gateway.deleteCloudBotStoreListing(slugOrId);
      return jsonResponse(result, 200);
    },
  ),

  defineBotvisRoute(
    "gateway.bot-store.pull",
    "POST",
    BOTVIS_HTTP_ROUTES.botStoreCloudPull,
    async (ctx) => {
      const slugOrId = requireParam(ctx.params, "slugOrId");
      const body = ctx.readBody<{ updateExistingBotId?: string }>();
      const result = await ctx.cp.gateway.pullCloudBotStoreListing(slugOrId, {
        updateExistingBotId: body.updateExistingBotId,
      });
      return jsonResponse(result, 200);
    },
  ),
];
