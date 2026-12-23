import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { BotvisControlPlane } from "./runtime.ts";

const tempDirs: string[] = [];

function createTempCp(fetchImpl: typeof fetch) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-feedback-test-"));
  tempDirs.push(dir);
  const cp = new BotvisControlPlane({
    dataDir: dir,
    dbPath: NodePath.join(dir, "state.sqlite"),
    skipSeed: true,
    disableAssetHubServer: true,
    gatewayWebUrl: "https://botvis.dev",
    gatewayFetch: fetchImpl,
  });
  return cp;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("BotvisFeedbackService", () => {
  it("submits feedback, syncs admin replies, tracks unread count, marks read, and sends follow-up", async () => {
    let remoteItems: Array<Record<string, unknown>> = [];
    let capturedClientToken: string | null = null;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const token = headers.get("x-botvis-feedback-token");

      if (url === "https://botvis.dev/api/v1/feedback" && method === "POST") {
        capturedClientToken = token;
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const record = {
          id: "fb_test_1",
          installId: null,
          title: body.title ?? null,
          userId: null,
          userName: body.userName ?? null,
          message: body.message,
          contactEmail: body.contactEmail ?? null,
          category: body.category ?? "general",
          appVersion: body.appVersion ?? null,
          environment: body.environment ?? null,
          status: "new",
          lastReplyAt: null,
          lastReplyRole: null,
          replies: [],
          submittedAt: "2026-12-23T01:00:00.000Z",
          createdAt: "2026-12-23T01:00:00.000Z",
          updatedAt: "2026-12-23T01:00:00.000Z",
        };
        remoteItems = [record];
        return new Response(JSON.stringify({ ok: true, id: record.id, feedback: record }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.startsWith("https://botvis.dev/api/v1/feedback/mine") && method === "GET") {
        expect(token).toBe(capturedClientToken);
        return new Response(JSON.stringify({ items: remoteItems }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url === "https://botvis.dev/api/v1/feedback/fb_test_1/reply" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { message: string };
        const reply = {
          id: "fbr_user_1",
          feedbackId: "fb_test_1",
          authorRole: "user",
          authorUserId: null,
          authorName: null,
          message: body.message,
          createdAt: "2026-12-23T03:00:00.000Z",
        };
        const current = remoteItems[0]!;
        const updated = {
          ...current,
          status: "new",
          lastReplyAt: reply.createdAt,
          lastReplyRole: "user",
          updatedAt: reply.createdAt,
          replies: [...(current.replies as unknown[]), reply],
        };
        remoteItems = [updated];
        return new Response(JSON.stringify({ ok: true, reply, feedback: updated }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    };

    const cp = createTempCp(mockFetch);
    const events: string[] = [];
    const unsubscribe = cp.subscribe((evt) => events.push(evt.type));

    try {
      // 1. Before submitting anything and when signed out, sync is a no-op
      const initial = await cp.feedback.listFeedback({ sync: true });
      expect(initial.items).toEqual([]);
      expect(initial.unreadReplyCount).toBe(0);

      // 2. Submit feedback
      const created = await cp.feedback.submitFeedback({
        category: "bug",
        title: "Export modal freezes",
        message: "Clicking export freezes the dialog.",
        contact: "user@example.com",
        appVersion: "1.2.3",
      });
      expect(created.id).toBe("fb_test_1");
      expect(created.unreadReplyCount).toBe(0);
      expect(capturedClientToken).toBeTruthy();

      // 3. Admin replies on botvis.dev
      const adminReply = {
        id: "fbr_admin_1",
        feedbackId: "fb_test_1",
        authorRole: "admin",
        authorUserId: "usr_admin",
        authorName: "YangKui",
        message: "We reproduced and fixed this in v1.2.4!",
        createdAt: "2026-12-23T02:00:00.000Z",
      };
      remoteItems = [
        {
          ...remoteItems[0]!,
          status: "reviewed",
          lastReplyAt: adminReply.createdAt,
          lastReplyRole: "admin",
          updatedAt: adminReply.createdAt,
          replies: [adminReply],
        },
      ];

      // 4. Sync brings admin reply into local state as UNREAD
      const synced = await cp.feedback.listFeedback({ sync: true });
      expect(synced.unreadReplyCount).toBe(1);
      expect(synced.items[0]?.hasUnreadReply).toBe(true);
      expect(synced.items[0]?.replies[0]?.message).toContain("v1.2.4");
      expect(events).toContain("feedback.updated");

      // 5. Mark read clears unread count
      const afterRead = cp.feedback.markFeedbackRead("fb_test_1");
      expect(afterRead.unreadReplyCount).toBe(0);
      expect(afterRead.items[0]?.hasUnreadReply).toBe(false);

      // 6. User posts a follow-up reply
      const followUp = await cp.feedback.replyToFeedback("fb_test_1", "Confirmed fixed, thanks!");
      expect(followUp.reply.authorRole).toBe("user");
      expect(followUp.feedback.replies).toHaveLength(2);
      expect(followUp.feedback.unreadReplyCount).toBe(0);
    } finally {
      unsubscribe();
      cp.close();
    }
  });
});
