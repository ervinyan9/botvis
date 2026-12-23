import { describe, expect, it } from "vite-plus/test";
import {
  buildEmbeddedAppRefreshMessage,
  formatEmbeddedAppSendToAiPrompt,
  parseEmbeddedAppSendToAiMessage,
} from "./EmbeddedAppView.logic.ts";

describe("EmbeddedAppView bidirectional postMessage bridge (P2-5)", () => {
  it("accepts only same-origin botvis:send-to-ai messages for the expected app", () => {
    const valid = parseEmbeddedAppSendToAiMessage({
      eventOrigin: "http://127.0.0.1:3773",
      expectedOrigin: "http://127.0.0.1:3773",
      expectedAppSlug: "sales-crm",
      data: {
        type: "botvis:send-to-ai",
        appSlug: "sales-crm",
        summary: "Analyze 2 leads",
        records: [
          { id: "1", title: "Lead A", amount: 500 },
          { id: "2", title: "Lead B", amount: 900 },
        ],
        autoSend: true,
      },
    });
    expect(valid).not.toBeNull();
    expect(valid?.records).toHaveLength(2);
    expect(valid?.autoSend).toBe(true);

    // Reject cross-origin message
    expect(
      parseEmbeddedAppSendToAiMessage({
        eventOrigin: "https://evil.example",
        expectedOrigin: "http://127.0.0.1:3773",
        expectedAppSlug: "sales-crm",
        data: { type: "botvis:send-to-ai", appSlug: "sales-crm" },
      }),
    ).toBeNull();

    // Reject mismatched appSlug
    expect(
      parseEmbeddedAppSendToAiMessage({
        eventOrigin: "http://127.0.0.1:3773",
        expectedOrigin: "http://127.0.0.1:3773",
        expectedAppSlug: "sales-crm",
        data: { type: "botvis:send-to-ai", appSlug: "other-app" },
      }),
    ).toBeNull();
  });

  it("formats selected records into a structured prompt and builds refresh signals", () => {
    const prompt = formatEmbeddedAppSendToAiPrompt(
      {
        type: "botvis:send-to-ai",
        appSlug: "sales-crm",
        summary: "请汇总这 1 条客户记录",
        records: [{ id: "rec_1", title: "Acme", amount: 1200 }],
      },
      true,
    );
    expect(prompt).toContain("请汇总这 1 条客户记录");
    expect(prompt).toContain('"appSlug": "sales-crm"');
    expect(prompt).toContain('"title": "Acme"');

    const refresh = buildEmbeddedAppRefreshMessage("sales-crm", {
      toolName: "records_upsert",
      reason: "mcp_mutation",
      timestamp: "2026-12-23T02:00:00.000Z",
    });
    expect(refresh).toEqual({
      type: "botvis:refresh-data",
      appSlug: "sales-crm",
      toolName: "records_upsert",
      reason: "mcp_mutation",
      timestamp: "2026-12-23T02:00:00.000Z",
    });
  });
});
