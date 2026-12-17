import { BOTVIS_EXTENSION_OWNER_ID } from "@botvis/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  defineExperimentalServerFeature,
  eraseExperimentalServerLayer,
  forkParked,
  ServerSettingsService,
  ThreadManagementService,
} from "../../../apps/server/src/extensionApi.ts";
import { ScheduledTaskService } from "../../../apps/server/src/scheduledTasks/ScheduledTaskService.ts";
import { migrateAllChatsToGlobalMemory } from "./allChatsMemoryMigration.ts";
import {
  makeBotWebhookHandler,
  watchBotvisHostThreads,
  watchCoreProjectMetadataUpdates,
} from "./chatBridge.ts";
import { watchBotvisConversationMaintenance } from "./conversationMaintenance.ts";
import { BOTVIS_HTTP_ROUTE_CONTRIBUTIONS } from "./httpRoutes.ts";
import * as OrchestratorMcpService from "../../../apps/server/src/mcp/OrchestratorMcpService.ts";
import { BotvisMcpToolsLive } from "./mcpTools.ts";
import { BOTVIS_RPC_CONTRIBUTION } from "./rpc.ts";
import { BotvisControlPlaneLive, BotvisControlPlaneService } from "./runtime.ts";
import { BotvisTelemetryPingLive } from "./telemetry/index.ts";
import { BotvisTurnContextLive } from "./turnContext.ts";

const BotvisTurnContextFeatureLive = BotvisTurnContextLive.pipe(
  Layer.provide(BotvisControlPlaneLive),
);

const BotvisHostThreadWatcherLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const cp = yield* BotvisControlPlaneService;
    const schedules = yield* Effect.serviceOption(ScheduledTaskService);
    if (schedules._tag === "Some" && schedules.value.registerBotWebhooks) {
      const context = yield* Effect.context<never>();
      const handler = makeBotWebhookHandler(cp);
      yield* schedules.value.registerBotWebhooks({
        ...handler,
        launch: (input) => handler.launch(input).pipe(Effect.provideContext(context)),
      });
    }
    const serverSettings = yield* Effect.serviceOption(ServerSettingsService);
    if (serverSettings._tag === "Some") {
      yield* migrateAllChatsToGlobalMemory(cp, serverSettings.value).pipe(
        Effect.tap((result) =>
          !result.skipped && result.migratedIds.length > 0
            ? Effect.logInfo(
                "Migrated Settings -> Instructions -> All chats rules into global shared memory",
                {
                  migratedCount: result.migratedIds.length,
                  retainedBlocks: result.retainedBlocks,
                },
              )
            : Effect.void,
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("Botvis allChats global memory migration failed", { cause }),
        ),
      );
    }
    const threads = yield* Effect.serviceOption(ThreadManagementService);
    if (threads._tag === "Some") {
      yield* forkParked(
        cp.memoryHistory.watch((input) => threads.value.listMemoryHistoryPage(input)),
      );
    }
    yield* forkParked(
      watchBotvisHostThreads(cp).pipe(
        Effect.catch((cause) => Effect.logError("Botvis host thread watcher failed", { cause })),
      ),
    );
    yield* forkParked(
      watchCoreProjectMetadataUpdates(cp).pipe(
        Effect.catch((cause) =>
          Effect.logError("Botvis core project metadata watcher failed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      watchBotvisConversationMaintenance(cp).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Botvis conversation maintenance watcher failed", { cause }),
        ),
      ),
    );
  }),
).pipe(Layer.provide(BotvisControlPlaneLive));

export const BOTVIS_SERVER_FEATURE = defineExperimentalServerFeature({
  id: BOTVIS_EXTENSION_OWNER_ID,
  version: 1,
  layers: [
    {
      id: "botvis-control-plane",
      ownerId: BOTVIS_EXTENSION_OWNER_ID,
      version: 1,
      layer: eraseExperimentalServerLayer(BotvisControlPlaneLive),
    },
    {
      id: "botvis-telemetry",
      ownerId: BOTVIS_EXTENSION_OWNER_ID,
      version: 1,
      layer: eraseExperimentalServerLayer(BotvisTelemetryPingLive),
    },
    {
      id: "botvis-turn-context",
      ownerId: BOTVIS_EXTENSION_OWNER_ID,
      version: 1,
      layer: eraseExperimentalServerLayer(BotvisTurnContextFeatureLive),
    },
    {
      id: "botvis-host-thread-watcher",
      ownerId: BOTVIS_EXTENSION_OWNER_ID,
      version: 1,
      layer: eraseExperimentalServerLayer(BotvisHostThreadWatcherLive),
    },
  ],
  mcpTools: [
    {
      id: "botvis-mcp-tools",
      ownerId: BOTVIS_EXTENSION_OWNER_ID,
      version: 1,
      layer: eraseExperimentalServerLayer(
        BotvisMcpToolsLive.pipe(Layer.provide(OrchestratorMcpService.layer)),
      ),
    },
  ],
  httpRoutes: BOTVIS_HTTP_ROUTE_CONTRIBUTIONS,
  rpc: [BOTVIS_RPC_CONTRIBUTION],
});
