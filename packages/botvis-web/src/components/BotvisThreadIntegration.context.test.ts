import type { ThreadBotvisContextResponse } from "@botvis/contracts";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  bumpBotvisEventVersion,
  resetBotvisForEnvironmentSwitch,
  syncBotvisBots,
} from "../context/BotvisContext.tsx";
import type { BotRosterItem, BotvisApiClient } from "../api.ts";
import {
  botvisComposerRecipients,
  ensureBotvisSnapshotSynced,
  refreshBotvisThreadContext,
} from "./BotvisThreadIntegration.tsx";

const context: ThreadBotvisContextResponse = {
  mode: "project",
  bot: null,
  project: null,
  conversationId: null,
  tasks: [],
  approvals: [],
  memoryProposals: [],
  quickCommandProposals: [],
  turnEnrichments: [],
  legacyMessages: [],
};

describe("refreshBotvisThreadContext", () => {
  it("evicts unobserved contexts across project keys without waiting for the next refresh", async () => {
    const api = { getThreadContext: vi.fn(async () => context) };
    const env = EnvironmentId.make("eviction");
    const load = (id: string) =>
      refreshBotvisThreadContext(api, id, "p", env, { reuseWithinMs: 120_000 });
    for (let i = 0; i < 10; i++) await load(String(i));
    expect(api.getThreadContext).toHaveBeenCalledWith("0", "p", "timeline");
    await load("9");
    await load("0");
    expect(api.getThreadContext).toHaveBeenCalledTimes(11);
  });

  it("reuses a recent mount only until an event, manual refresh or expiry", async () => {
    const api = { getThreadContext: vi.fn(async () => context) };
    const env = EnvironmentId.make("local");
    const mount = () =>
      refreshBotvisThreadContext(api, "thread-1", null, env, { reuseWithinMs: 2_000 });
    using now = vi.spyOn(Date, "now").mockReturnValue(1_000);

    await Promise.all([mount(), mount()]);
    await mount();
    expect(api.getThreadContext).toHaveBeenCalledTimes(1);

    bumpBotvisEventVersion(EnvironmentId.make("other"));
    await mount();
    expect(api.getThreadContext).toHaveBeenCalledTimes(1);

    bumpBotvisEventVersion(env);
    await mount();
    expect(api.getThreadContext).toHaveBeenCalledTimes(2);
    await refreshBotvisThreadContext(api, "thread-1", null, env);
    expect(api.getThreadContext).toHaveBeenCalledTimes(3);
    now.mockReturnValue(3_000);
    await mount();
    expect(api.getThreadContext).toHaveBeenCalledTimes(4);
  });

  it("revalidates when an event arrives during a request", async () => {
    const fresh = { ...context };
    const api = { getThreadContext: vi.fn(async () => fresh).mockResolvedValueOnce(context) };
    const env = EnvironmentId.make("remote");
    const mount = () =>
      refreshBotvisThreadContext(api, "pending", null, env, { reuseWithinMs: 2_000 });
    const first = mount();
    bumpBotvisEventVersion(env);
    const second = mount();
    expect(await first).toBe(context);
    expect(await second).toBe(fresh);
  });

  it("keeps environments and projects separate and retries failed loads", async () => {
    const api = {
      getThreadContext: vi.fn(async () => context).mockRejectedValueOnce(new Error("offline")),
    };
    const mount = (env: string, project: string) =>
      refreshBotvisThreadContext(api, "shared", project, EnvironmentId.make(env), {
        reuseWithinMs: 2_000,
      });
    expect(await mount("a", "one")).toBeNull();
    expect(await mount("a", "one")).toBe(context);
    await mount("b", "one");
    await mount("a", "two");
    expect(api.getThreadContext).toHaveBeenCalledTimes(4);
  });
});

function makeBot(id: string, name: string): BotRosterItem {
  return {
    id,
    name,
    enabled: true,
    unread: 0,
    needsAction: 0,
    approvals: 0,
    running: 0,
    waiting: 0,
    lastRunStatus: null,
  };
}

describe("ensureBotvisSnapshotSynced and composer recipients bot rename freshness", () => {
  it("refetches renamed bots when a refresh event occurred while no composer was subscribed", async () => {
    const env = EnvironmentId.make("rename-stale-env");
    let currentName = "旧名字Bot";
    const api = {
      baseUrl: "https://rename-stale.test",
      listBots: vi.fn(async () => [makeBot("bot-1", currentName), makeBot("bot-2", "内容出稿")]),
      searchProjects: vi.fn(async () => []),
      listSchedules: vi.fn(async () => []),
    } as unknown as BotvisApiClient;

    await ensureBotvisSnapshotSynced(api, { environmentId: env });
    expect(
      botvisComposerRecipients({ environmentId: env, threadId: null }).map((r) => r.name),
    ).toContain("旧名字Bot");

    // Simulate renaming the bot in Bot Settings while no chat composer is subscribed.
    currentName = "新名字Bot";
    bumpBotvisEventVersion(env);

    // Switching to another session calls ensureBotvisSnapshotSynced without `force: true`.
    await ensureBotvisSnapshotSynced(api, { environmentId: env });
    const names = botvisComposerRecipients({ environmentId: env, threadId: null }).map(
      (r) => r.name,
    );
    expect(names).toContain("新名字Bot");
    expect(names).not.toContain("旧名字Bot");
  });

  it("immediately mirrors syncBotvisBots renames into the active environment composer recipients", async () => {
    const env = EnvironmentId.make("rename-sync-env");
    resetBotvisForEnvironmentSwitch(env);
    const api = {
      baseUrl: "https://rename-sync.test",
      listBots: vi.fn(async () => [makeBot("bot-1", "改名前"), makeBot("bot-2", "助手")]),
      searchProjects: vi.fn(async () => []),
      listSchedules: vi.fn(async () => []),
    } as unknown as BotvisApiClient;

    await ensureBotvisSnapshotSynced(api, { environmentId: env });
    expect(
      botvisComposerRecipients({ environmentId: env, threadId: null }).map((r) => r.name),
    ).toContain("改名前");

    // BotvisHubView / startBadgeSync calls syncBotvisBots right after saving.
    syncBotvisBots([makeBot("bot-1", "改名后"), makeBot("bot-2", "助手")]);

    const names = botvisComposerRecipients({ environmentId: env, threadId: null }).map(
      (r) => r.name,
    );
    expect(names).toContain("改名后");
    expect(names).not.toContain("改名前");
  });

  it("prevents an older in-flight snapshot sync from overwriting a newer renamed bot snapshot", async () => {
    const env = EnvironmentId.make("rename-race-env");
    let resolveStale!: (value: BotRosterItem[]) => void;
    const stalePromise = new Promise<BotRosterItem[]>((resolve) => {
      resolveStale = resolve;
    });
    const api = {
      baseUrl: "https://rename-race.test",
      listBots: vi
        .fn<() => Promise<BotRosterItem[]>>()
        .mockReturnValueOnce(stalePromise)
        .mockResolvedValueOnce([makeBot("bot-1", "最新名称")]),
      searchProjects: vi.fn(async () => []),
      listSchedules: vi.fn(async () => []),
    } as unknown as BotvisApiClient;

    const first = ensureBotvisSnapshotSynced(api, { environmentId: env });
    bumpBotvisEventVersion(env);
    const second = ensureBotvisSnapshotSynced(api, { environmentId: env, force: true });
    await second;

    resolveStale([makeBot("bot-1", "过期旧名称")]);
    await first;

    const names = botvisComposerRecipients({ environmentId: env, threadId: null }).map(
      (r) => r.name,
    );
    expect(names).toEqual(["最新名称"]);
  });
});
