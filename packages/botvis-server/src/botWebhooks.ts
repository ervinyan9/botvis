import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  BOTVIS_CHAT_PROJECT_ID,
  ScheduledTaskError,
  ScheduledTaskUpsertInput,
  isRuntimeModeAbove,
  type ScheduledTask,
  type ModelSelection,
  type RuntimeMode,
} from "@t3tools/contracts";
import type { ScheduledTaskService } from "../../../apps/server/src/scheduledTasks/ScheduledTaskService.ts";

const hookError = (message: string) => new ScheduledTaskError({ message });

const webhookArgs = Schema.Struct({
  action: Schema.Literals(["list", "create", "update", "rotate", "delete"]),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  promptTemplate: Schema.optional(Schema.String),
  enabled: Schema.optional(Schema.Boolean),
  concurrency: Schema.optional(Schema.Literals(["queue", "skip", "allow"])),
  replayKey: Schema.optional(Schema.String),
});

const decodeArgs = Schema.decodeUnknownEffect(webhookArgs);
const decodeInput = Schema.decodeEffect(ScheduledTaskUpsertInput);

function describeBotHook(task: ScheduledTask) {
  const schedule = task.schedule.type === "webhook" ? task.schedule : null;
  return {
    id: task.id,
    botId: schedule?.bot?.id,
    name: task.title,
    enabled: task.enabled,
    promptTemplate: task.prompt,
    concurrency: schedule?.bot?.concurrency,
    replayKey: schedule?.dedupe?.replayKey,
    signed: task.webhook?.hasSecret,
    publicAddressAvailable: Boolean(task.webhook?.url),
    lastRunStatus: task.lastRunStatus,
    runCount: task.runCount,
    copyAddressIn: "Settings > Scheduled tasks > select this webhook",
  };
}

export const manageBotWebhook = Effect.fn("BotvisMcpTools.manageWebhook")(function* (
  service: ScheduledTaskService["Service"],
  caller: { botId: string; modelSelection: ModelSelection; runtimeMode: RuntimeMode },
  raw: unknown,
) {
  const args = yield* decodeArgs(raw).pipe(
    Effect.mapError(() => hookError("Invalid webhook action or fields.")),
  );
  const { tasks } = yield* service.list();
  const own = tasks.filter(
    (task) => task.schedule.type === "webhook" && task.schedule.bot?.id === caller.botId,
  );
  if (args.action === "list") return { webhooks: own.map(describeBotHook) };
  const existing = args.action === "create" ? undefined : own.find((task) => task.id === args.id);
  if (args.action !== "create" && !existing)
    return yield* hookError("Webhook not found for this Bot. List webhooks first.");
  if (existing && isRuntimeModeAbove(existing.runtimeMode, caller.runtimeMode)) {
    return yield* hookError("The webhook has broader permissions than this chat.");
  }
  if (existing && args.action === "delete") {
    yield* service.delete({ id: existing.id });
    return { deleted: existing.id };
  }
  if (existing && args.action === "rotate") {
    return describeBotHook((yield* service.rotateWebhookToken({ id: existing.id })).task);
  }
  const saved = existing?.schedule.type === "webhook" ? existing.schedule : undefined;
  const title = args.name?.trim() ?? existing?.title;
  const prompt = args.promptTemplate?.trim() ?? existing?.prompt;
  if (!title || !prompt) return yield* hookError("Provide a name and promptTemplate.");
  if (!existing && own.some((hook) => hook.title === title)) {
    return yield* hookError("A webhook with this name exists. List webhooks before updating it.");
  }
  const replayKey =
    args.replayKey === undefined
      ? saved
        ? saved.dedupe?.replayKey
        : "{{body.eventId}}"
      : args.replayKey.trim();
  const input = yield* decodeInput({
    ...(existing ? { id: existing.id, requireExisting: true } : {}),
    title,
    prompt,
    enabled: args.enabled ?? existing?.enabled ?? true,
    projectId: BOTVIS_CHAT_PROJECT_ID,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: existing?.modelSelection ?? caller.modelSelection,
    runtimeMode: existing?.runtimeMode ?? caller.runtimeMode,
    interactionMode: "default",
    creationSource: "mcp",
    schedule: {
      ...saved,
      type: "webhook",
      bot: {
        id: caller.botId,
        useBotModel: saved?.bot?.useBotModel ?? true,
        concurrency: args.concurrency ?? saved?.bot?.concurrency ?? "queue",
      },
      dedupe: { ...saved?.dedupe, replayKey: replayKey || undefined },
    },
  }).pipe(
    Effect.mapError(() =>
      hookError("Invalid webhook configuration. Check the replay key template."),
    ),
  );
  return describeBotHook((yield* service.upsert(input)).task);
});
