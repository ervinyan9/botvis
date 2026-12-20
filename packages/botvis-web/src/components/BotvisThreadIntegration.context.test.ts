import type { ThreadBotvisContextResponse } from "@botvis/contracts";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { bumpBotvisEventVersion } from "../context/BotvisContext.tsx";
import { refreshBotvisThreadContext } from "./BotvisThreadIntegration.tsx";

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
