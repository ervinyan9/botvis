import {
  BOTVIS_HTTP_ROUTES,
  type BotPackCapabilitySlotSpec,
  type BotPackInstallInput,
  type BotPackManifestV2,
  type BotPackSanitizePreviewInput,
  type BotPackUninstallInput,
  type BotPackUpdateApplyInput,
  type BotvisByokSlotConfig,
  type BotvisCapabilityChannelMode,
  type BotvisCapabilityCode,
  type CloudBotStorePublishInput,
  type CloudBotStoreUpdateInput,
  type FeishuConnectorConfigPatch,
} from "@botvis/contracts";
import type { HttpRouteContribution } from "../../../apps/server/src/extensionApi.ts";
import {
  applyBotPackUpdate,
  builtinTemplateToManifestV2,
  cloudListingToManifestV2,
  detachBotPack,
  getInstalledBotPack,
  installBotPack,
  listInstalledBotPacks,
  planBotPackUninstall,
  planBotPackUpdate,
  preflightBotPack,
  probeLocalCapabilitySlots,
  rollbackBotPackUpdate,
  runBotPackSmokeTest,
  uninstallBotPack,
} from "./botPackEngine.ts";
import {
  buildSanitizedBotPack,
  parseBotPackBundle,
  serializeBotPackBundle,
} from "./botPackSanitizer.ts";
import { NotFoundError, ValidationError } from "./errors.ts";
import {
  buildFeishuOAuthStartUrl,
  getFeishuConnectorConfig,
  updateFeishuConnectorConfig,
} from "./feishuSync.ts";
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

  // Bot Pack v2 Engine Routes (B1 - B5)

  defineBotvisRoute("packs.list", "GET", BOTVIS_HTTP_ROUTES.botPacks, ({ cp }) => {
    return jsonResponse({ packs: listInstalledBotPacks(cp) }, 200);
  }),

  defineBotvisRoute("packs.get", "GET", BOTVIS_HTTP_ROUTES.botPackById, ({ cp, params }) => {
    const packInstanceId = requireParam(params, "packInstanceId");
    const pack = getInstalledBotPack(cp, packInstanceId);
    if (!pack) throw new NotFoundError(`Installed Bot Pack "${packInstanceId}" not found`);
    return jsonResponse({ pack }, 200);
  }),

  defineBotvisRoute("packs.preflight", "POST", BOTVIS_HTTP_ROUTES.botPackPreflight, async (ctx) => {
    const body = ctx.readBody<{
      manifest?: BotPackManifestV2;
      templateId?: string;
      cloudSlug?: string;
    }>();
    let manifest: BotPackManifestV2;
    if (body.manifest) {
      manifest = body.manifest;
    } else if (body.templateId) {
      manifest = builtinTemplateToManifestV2(ctx.cp.getBotTemplate(body.templateId));
    } else if (body.cloudSlug) {
      const detail = await ctx.cp.gateway.getCloudBotStoreListing(body.cloudSlug);
      manifest = cloudListingToManifestV2(detail.listing);
    } else {
      throw new ValidationError("Provide one of 'manifest', 'templateId', or 'cloudSlug'");
    }
    const report = await preflightBotPack(ctx.cp, manifest);
    return jsonResponse({ report }, 200);
  }),

  defineBotvisRoute("packs.install", "POST", BOTVIS_HTTP_ROUTES.botPackInstall, async (ctx) => {
    const body = ctx.readBody() as unknown as BotPackInstallInput;
    let manifest: BotPackManifestV2;
    let source = body.source ?? "builtin";
    let listingId = body.listingId ?? null;
    let cloudListing: {
      readonly id: string;
      readonly slug: string;
      readonly latestVersion: string;
    } | null = null;
    if (body.manifest) {
      manifest = body.manifest;
      source = body.source ?? "file";
    } else if (body.templateId) {
      manifest = builtinTemplateToManifestV2(ctx.cp.getBotTemplate(body.templateId));
      source = "builtin";
    } else if (body.cloudSlug) {
      const detail = await ctx.cp.gateway.getCloudBotStoreListing(body.cloudSlug);
      manifest = cloudListingToManifestV2(detail.listing);
      source = "cloud";
      listingId = detail.listing.id;
      cloudListing = detail.listing;
    } else {
      throw new ValidationError("Provide one of 'manifest', 'templateId', or 'cloudSlug'");
    }
    const result = installBotPack(ctx.cp, manifest, {
      source,
      listingId,
      acceptPermissions: body.acceptPermissions,
      allowIncompatibleOs: body.allowIncompatibleOs,
      slotBindings: body.slotBindings,
      locale: body.locale,
    });
    if (cloudListing) {
      ctx.cp.gateway.recordInstalledCloudStoreLink({
        botId: result.primaryBotId,
        listingId: cloudListing.id,
        slug: cloudListing.slug,
        version: cloudListing.latestVersion,
      });
    }
    return jsonResponse(result, 201);
  }),

  defineBotvisRoute(
    "packs.update-plan",
    "POST",
    BOTVIS_HTTP_ROUTES.botPackUpdatePlan,
    async (ctx) => {
      const packInstanceId = requireParam(ctx.params, "packInstanceId");
      const body = ctx.readBody<{ targetManifest?: BotPackManifestV2; cloudSlug?: string }>();
      const lock = getInstalledBotPack(ctx.cp, packInstanceId);
      if (!lock) throw new NotFoundError(`Installed Bot Pack "${packInstanceId}" not found`);
      let targetManifest = body.targetManifest;
      if (!targetManifest) {
        const slug = body.cloudSlug?.trim() || lock.slug;
        const detail = await ctx.cp.gateway.getCloudBotStoreListing(slug);
        targetManifest = cloudListingToManifestV2(detail.listing);
      }
      const plan = await planBotPackUpdate(ctx.cp, packInstanceId, targetManifest);
      return jsonResponse({ plan }, 200);
    },
  ),

  defineBotvisRoute(
    "packs.update-apply",
    "POST",
    BOTVIS_HTTP_ROUTES.botPackUpdateApply,
    async (ctx) => {
      const packInstanceId = requireParam(ctx.params, "packInstanceId");
      const body = ctx.readBody() as unknown as BotPackUpdateApplyInput;
      const lock = getInstalledBotPack(ctx.cp, packInstanceId);
      if (!lock) throw new NotFoundError(`Installed Bot Pack "${packInstanceId}" not found`);
      let targetManifest = body.targetManifest;
      if (!targetManifest) {
        const slug = body.cloudSlug?.trim() || lock.slug;
        const detail = await ctx.cp.gateway.getCloudBotStoreListing(slug);
        targetManifest = cloudListingToManifestV2(detail.listing);
      }
      const result = await applyBotPackUpdate(ctx.cp, packInstanceId, targetManifest, {
        resolutions: body.resolutions,
        confirmStructuralChanges: body.confirmStructuralChanges,
      });
      if (result.pack.source === "cloud" && result.pack.listingId) {
        const primaryBotId = Object.values(result.pack.memberMap)[0]?.botId;
        if (primaryBotId) {
          ctx.cp.gateway.recordInstalledCloudStoreLink({
            botId: primaryBotId,
            listingId: result.pack.listingId,
            slug: result.pack.slug,
            version: result.pack.version,
          });
        }
      }
      return jsonResponse(result, 200);
    },
  ),

  defineBotvisRoute("packs.rollback", "POST", BOTVIS_HTTP_ROUTES.botPackRollback, (ctx) => {
    const packInstanceId = requireParam(ctx.params, "packInstanceId");
    const body = ctx.readBody<{ snapshotId?: string }>();
    const result = rollbackBotPackUpdate(ctx.cp, packInstanceId, body.snapshotId);
    return jsonResponse(result, 200);
  }),

  defineBotvisRoute("packs.detach", "POST", BOTVIS_HTTP_ROUTES.botPackDetach, (ctx) => {
    const packInstanceId = requireParam(ctx.params, "packInstanceId");
    const pack = detachBotPack(ctx.cp, packInstanceId);
    return jsonResponse({ pack }, 200);
  }),

  defineBotvisRoute("packs.smoke-test", "POST", BOTVIS_HTTP_ROUTES.botPackSmokeTest, (ctx) => {
    const packInstanceId = requireParam(ctx.params, "packInstanceId");
    const result = runBotPackSmokeTest(ctx.cp, packInstanceId);
    return jsonResponse({ result }, 200);
  }),

  defineBotvisRoute(
    "packs.uninstall-plan",
    "GET",
    BOTVIS_HTTP_ROUTES.botPackUninstallPlan,
    ({ cp, params }) => {
      const packInstanceId = requireParam(params, "packInstanceId");
      const plan = planBotPackUninstall(cp, packInstanceId);
      return jsonResponse({ plan }, 200);
    },
  ),

  defineBotvisRoute("packs.uninstall", "POST", BOTVIS_HTTP_ROUTES.botPackUninstall, (ctx) => {
    const packInstanceId = requireParam(ctx.params, "packInstanceId");
    const body = ctx.readBody<Partial<BotPackUninstallInput>>();
    const result = uninstallBotPack(ctx.cp, packInstanceId, {
      dataDisposition: body.dataDisposition === "purge" ? "purge" : "backup",
      memoryDisposition: body.memoryDisposition === "purge" ? "purge" : "backup",
    });
    return jsonResponse({ result }, 200);
  }),

  // B4: Sanitizer preview, .botpack export/import, and Pack v2 cloud publish
  defineBotvisRoute(
    "packs.export.preview",
    "POST",
    BOTVIS_HTTP_ROUTES.botPackSanitizePreview,
    (ctx) => {
      const body = ctx.readBody<Partial<BotPackSanitizePreviewInput>>();
      if (!Array.isArray(body.botIds) || body.botIds.length === 0) {
        throw new ValidationError("Field 'botIds' must be a non-empty array");
      }
      const preview = buildSanitizedBotPack(ctx.cp, {
        ...(body as BotPackSanitizePreviewInput),
        botIds: body.botIds,
      });
      return jsonResponse(preview, 200);
    },
  ),

  defineBotvisRoute("packs.export", "POST", BOTVIS_HTTP_ROUTES.botPackExport, (ctx) => {
    const body = ctx.readBody<
      Partial<BotPackSanitizePreviewInput> & { manifest?: BotPackManifestV2 }
    >();
    const manifest =
      body.manifest ??
      buildSanitizedBotPack(ctx.cp, {
        ...(body as BotPackSanitizePreviewInput),
        botIds: body.botIds ?? [],
      }).manifest;
    const bundle = serializeBotPackBundle(manifest);
    return jsonResponse({ bundle, filename: `${manifest.slug}-v${manifest.version}.botpack` }, 200);
  }),

  defineBotvisRoute(
    "packs.import.preview",
    "POST",
    BOTVIS_HTTP_ROUTES.botPackImportPreview,
    async (ctx) => {
      const body = ctx.readBody<{ bundle?: unknown; rawJson?: string }>();
      const manifest = parseBotPackBundle(body.bundle ?? body.rawJson);
      const report = await preflightBotPack(ctx.cp, manifest);
      return jsonResponse({ manifest, report }, 200);
    },
  ),

  defineBotvisRoute("packs.publish", "POST", BOTVIS_HTTP_ROUTES.botPackPublish, async (ctx) => {
    const body = ctx.readBody<
      Partial<BotPackSanitizePreviewInput> & { manifest?: BotPackManifestV2 }
    >();
    const manifest =
      body.manifest ??
      buildSanitizedBotPack(ctx.cp, {
        ...(body as BotPackSanitizePreviewInput),
        botIds: body.botIds ?? [],
      }).manifest;
    const published = await ctx.cp.gateway.publishBotPackToCloudStore(manifest);
    return jsonResponse(published, 201);
  }),

  // B5: Local Capability Slot Probe
  defineBotvisRoute(
    "connectors.slots.probe",
    "POST",
    BOTVIS_HTTP_ROUTES.connectorSlotProbe,
    (ctx) => {
      const body = ctx.readBody<{ slots?: BotPackCapabilitySlotSpec[] }>();
      const slots = Array.isArray(body.slots) ? body.slots : [];
      const results = probeLocalCapabilitySlots(ctx.cp, slots);
      return jsonResponse({ slots: results }, 200);
    },
  ),

  // B6: Feishu Real Open API Connector Config & OAuth Bridge
  defineBotvisRoute(
    "connectors.feishu.config.get",
    "GET",
    BOTVIS_HTTP_ROUTES.feishuConnectorConfig,
    ({ cp }) => {
      return jsonResponse({ config: getFeishuConnectorConfig(cp) }, 200);
    },
  ),

  defineBotvisRoute(
    "connectors.feishu.config.put",
    "PUT",
    BOTVIS_HTTP_ROUTES.feishuConnectorConfig,
    (ctx) => {
      const body = ctx.readBody() as unknown as FeishuConnectorConfigPatch;
      const config = updateFeishuConnectorConfig(ctx.cp, body);
      return jsonResponse({ config }, 200);
    },
  ),

  defineBotvisRoute(
    "connectors.feishu.oauth.start",
    "POST",
    BOTVIS_HTTP_ROUTES.feishuConnectorOAuthStart,
    (ctx) => {
      const body = ctx.readBody<{ redirectUri?: string }>();
      const result = buildFeishuOAuthStartUrl(ctx.cp, body.redirectUri);
      return jsonResponse(result, 200);
    },
  ),

  defineBotvisRoute(
    "connectors.feishu.oauth.complete",
    "POST",
    BOTVIS_HTTP_ROUTES.feishuConnectorOAuthComplete,
    (ctx) => {
      const body = ctx.readBody<{ accessToken?: string; callbackUrl?: string }>();
      let accessToken = body.accessToken?.trim() || "";
      if (!accessToken && body.callbackUrl?.trim()) {
        try {
          const parsed = new URL(body.callbackUrl.trim());
          accessToken = parsed.searchParams.get("access_token")?.trim() || "";
        } catch {
          throw new ValidationError("Invalid callbackUrl");
        }
      }
      if (!accessToken) {
        throw new ValidationError(
          "Field 'accessToken' or callbackUrl with access_token is required",
        );
      }
      const config = updateFeishuConnectorConfig(ctx.cp, {
        authMode: "oauth",
        oauthAccessToken: accessToken,
      });
      return jsonResponse({ config }, 200);
    },
  ),
];
