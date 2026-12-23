import {
  BOTVIS_HTTP_ROUTES,
  type BotvisFeedbackCategory,
  type BotvisFeedbackCreateInput,
} from "@botvis/contracts";
import type { HttpRouteContribution } from "../../../apps/server/src/extensionApi.ts";
import { ValidationError } from "./errors.ts";
import { defineBotvisRoute, jsonResponse, requireParam } from "./httpHelpers.ts";

const VALID_CATEGORIES = new Set<BotvisFeedbackCategory>(["bug", "feature", "question", "general"]);

export const BOTVIS_FEEDBACK_ROUTES: ReadonlyArray<HttpRouteContribution> = [
  defineBotvisRoute("feedback.list", "GET", BOTVIS_HTTP_ROUTES.feedbackList, async (ctx) => {
    const syncParam = ctx.query.get("sync");
    const sync = syncParam !== "0" && syncParam !== "false";
    const result = await ctx.cp.feedback.listFeedback({ sync });
    return jsonResponse(result, 200);
  }),

  defineBotvisRoute("feedback.create", "POST", BOTVIS_HTTP_ROUTES.feedbackList, async (ctx) => {
    const body = ctx.readBody<Partial<BotvisFeedbackCreateInput>>();
    if (typeof body.message !== "string" || !body.message.trim()) {
      throw new ValidationError("Field 'message' is required");
    }
    const category =
      typeof body.category === "string" &&
      VALID_CATEGORIES.has(body.category as BotvisFeedbackCategory)
        ? (body.category as BotvisFeedbackCategory)
        : "general";

    const feedback = await ctx.cp.feedback.submitFeedback({
      category,
      title: typeof body.title === "string" ? body.title : undefined,
      message: body.message,
      contact: typeof body.contact === "string" ? body.contact : undefined,
      includeSystemInfo:
        typeof body.includeSystemInfo === "boolean" ? body.includeSystemInfo : true,
      appVersion: typeof body.appVersion === "string" ? body.appVersion : undefined,
      systemLabel: typeof body.systemLabel === "string" ? body.systemLabel : undefined,
      providers: Array.isArray(body.providers)
        ? body.providers.filter((item): item is string => typeof item === "string")
        : undefined,
    });
    return jsonResponse({ ok: true, feedback }, 201);
  }),

  defineBotvisRoute("feedback.reply", "POST", BOTVIS_HTTP_ROUTES.feedbackReply, async (ctx) => {
    const feedbackId = requireParam(ctx.params, "feedbackId");
    const body = ctx.readBody<{ message?: string }>();
    if (typeof body.message !== "string" || !body.message.trim()) {
      throw new ValidationError("Field 'message' is required");
    }
    const result = await ctx.cp.feedback.replyToFeedback(feedbackId, body.message);
    return jsonResponse({ ok: true, ...result }, 201);
  }),

  defineBotvisRoute("feedback.read", "POST", BOTVIS_HTTP_ROUTES.feedbackMarkRead, (ctx) => {
    const feedbackId = requireParam(ctx.params, "feedbackId");
    const result = ctx.cp.feedback.markFeedbackRead(feedbackId);
    return jsonResponse({ ok: true, ...result }, 200);
  }),
];
