import { describe, expect, it } from "vite-plus/test";

import {
  appendDemoMessage,
  createDemoConversation,
  getDemoBots,
  getDemoConversations,
  getDemoMessagesForBot,
  getDemoProjects,
  getDemoProjectSessions,
  getDemoScheduleOccurrences,
  resolveDemoApproval,
  resolveDemoScheduleRunTarget,
  triggerDemoSchedule,
} from "./demoWorkspace";

describe("demoWorkspace", () => {
  it("provides dynamic relative timestamps, curated avatars, and sample files", () => {
    const bots = getDemoBots();
    expect(bots.length).toBeGreaterThanOrEqual(4);
    expect(bots[0]?.avatar).toBe("brand:botvis");
    for (const bot of bots) {
      expect(Date.parse(bot.updatedAt ?? "")).not.toBeNaN();
    }

    const messages = getDemoMessagesForBot("demo-bot-botvis");
    expect(messages.length).toBeGreaterThanOrEqual(2);
    expect(messages.some((msg) => (msg.files?.length ?? 0) > 0)).toBe(true);
    for (const msg of messages) {
      expect(Date.parse(msg.createdAt ?? "")).not.toBeNaN();
    }
  });

  it("exposes sample project sessions across all demo repositories", () => {
    const projects = getDemoProjects();
    const sessions = getDemoProjectSessions();
    expect(projects.length).toBe(5);
    expect(sessions.length).toBeGreaterThanOrEqual(5);
    for (const project of projects) {
      expect(sessions.some((s) => s.projectId === project.id)).toBe(true);
    }
  });

  it("resolves local approvals and clears Release Ops attention count", () => {
    const releaseMsgs = getDemoMessagesForBot("demo-bot-release");
    const pendingMsg = releaseMsgs.find((m) => m.approval?.status === "pending");
    expect(pendingMsg).toBeDefined();

    const updated = resolveDemoApproval("demo-bot-release", pendingMsg!.id, "approved");
    expect(updated.find((m) => m.id === pendingMsg!.id)?.approval?.status).toBe("approved");
    const releaseBot = getDemoBots().find((b) => b.id === "demo-bot-release");
    expect(releaseBot?.approvals).toBe(0);
    expect(releaseBot?.needsAction).toBe(0);
  });

  it("supports creating demo conversations, contextual replies, and schedule triggers offline", () => {
    const conv = createDemoConversation({
      botId: "demo-bot-botvis",
      projectId: "demo-proj-mobile",
    });
    expect(getDemoConversations().some((c) => c.id === conv.id)).toBe(true);

    const afterReply = appendDemoMessage("demo-bot-botvis", "Check privacy manifest", conv.id);
    const last = afterReply.at(-1);
    expect(last?.role).toBe("assistant");
    expect(last?.files?.some((f) => f.name === "PrivacyInfo.xcprivacy")).toBe(true);

    const beforeCount = getDemoScheduleOccurrences("demo-sched-3").length;
    const occ = triggerDemoSchedule("demo-sched-3");
    expect(occ.status).toBe("completed");
    expect(getDemoScheduleOccurrences("demo-sched-3").length).toBe(beforeCount + 1);

    const target = resolveDemoScheduleRunTarget({ scheduleId: "demo-sched-3" });
    expect(target.botId).toBe("demo-bot-infra");
    expect(target.conversationId).toBe("demo-conv-4");
  });
});
