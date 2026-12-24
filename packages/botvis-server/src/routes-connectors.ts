import {
  BOTVIS_EXTENSION_OWNER_ID,
  BOTVIS_HTTP_ROUTES,
  type CreateCustomMcpConnectorInput,
  type UpdateCustomMcpConnectorInput,
} from "@botvis/contracts";
import * as Effect from "effect/Effect";
import {
  ServerSettingsService,
  defineHttpRouteContribution,
  type HttpRouteContribution,
} from "../../../apps/server/src/extensionApi.ts";
import { NotFoundError } from "./errors.ts";
import { defineBotvisRoute, jsonResponse, requireParam } from "./httpHelpers.ts";
import {
  buildMcpConnectorsInventory,
  createCustomMcpConnector,
  deleteCustomMcpConnector,
  updateCustomMcpConnector,
} from "./mcpConnectors.ts";
import { BotvisControlPlaneService } from "./runtime.ts";

const listMcpConnectorsRoute = defineHttpRouteContribution({
  id: "connectors.mcp.list",
  ownerId: BOTVIS_EXTENSION_OWNER_ID,
  version: 1,
  method: "GET",
  path: BOTVIS_HTTP_ROUTES.mcpConnectors,
  handler: Effect.gen(function* () {
    const cp = yield* BotvisControlPlaneService;
    const serverSettingsOpt = yield* Effect.serviceOption(ServerSettingsService);
    const settings =
      serverSettingsOpt._tag === "Some"
        ? yield* serverSettingsOpt.value.getSettings.pipe(Effect.orElseSucceed(() => null))
        : null;

    const extraClaudeConfigDirs: string[] = [];
    const extraCodexHomes: string[] = [];
    if (settings?.providerInstances) {
      for (const instance of Object.values(settings.providerInstances)) {
        const record = instance as unknown as Record<string, unknown>;
        if (record.driver === "claudeAgent" && typeof record.configDir === "string") {
          extraClaudeConfigDirs.push(record.configDir);
        }
        if (record.driver === "codex" && typeof record.codexHome === "string") {
          extraCodexHomes.push(record.codexHome);
        }
      }
    }

    const inventory = buildMcpConnectorsInventory(cp, {
      extraClaudeConfigDirs,
      extraCodexHomes,
    });
    return jsonResponse(inventory, 200);
  }) as unknown as HttpRouteContribution["handler"],
});

export const BOTVIS_CONNECTOR_ROUTES: ReadonlyArray<HttpRouteContribution> = [
  listMcpConnectorsRoute,

  defineBotvisRoute("connectors.mcp.create", "POST", BOTVIS_HTTP_ROUTES.mcpConnectors, (ctx) => {
    const body = ctx.readBody<
      Record<string, unknown>
    >() as unknown as CreateCustomMcpConnectorInput;
    const connector = createCustomMcpConnector(ctx.cp.dataDirLayout.dataDir, body);
    return jsonResponse({ connector }, 201);
  }),

  defineBotvisRoute(
    "connectors.mcp.update",
    "PATCH",
    BOTVIS_HTTP_ROUTES.mcpConnectorById,
    (ctx) => {
      const connectorId = requireParam(ctx.params, "connectorId");
      const body = ctx.readBody<
        Record<string, unknown>
      >() as unknown as UpdateCustomMcpConnectorInput;
      const connector = updateCustomMcpConnector(ctx.cp.dataDirLayout.dataDir, connectorId, body);
      if (!connector) {
        throw new NotFoundError(`Custom MCP connector "${connectorId}" not found`);
      }
      return jsonResponse({ connector });
    },
  ),

  defineBotvisRoute(
    "connectors.mcp.delete",
    "DELETE",
    BOTVIS_HTTP_ROUTES.mcpConnectorById,
    (ctx) => {
      const connectorId = requireParam(ctx.params, "connectorId");
      const deleted = deleteCustomMcpConnector(ctx.cp.dataDirLayout.dataDir, connectorId);
      if (!deleted) {
        throw new NotFoundError(`Custom MCP connector "${connectorId}" not found`);
      }
      return jsonResponse({ ok: true, deletedId: connectorId });
    },
  ),
];
