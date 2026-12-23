import {
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { ParallelSubagentRunCard } from "../components/chat/ParallelSubagentRunCard";
import type { ParallelBranchModel } from "../components/chat/ParallelSubagentRunCard.logic";
import { captureUiStateSheet, type UiState } from "./uiStateSheet";

const NOW_MS = Date.now();
const T0 = DateTime.makeUnsafe(NOW_MS - 4_000);
const T1 = DateTime.makeUnsafe(NOW_MS - 3_000);
const T_MIX_START = DateTime.makeUnsafe(NOW_MS - 6_000);
const T_MIX_END = DateTime.makeUnsafe(NOW_MS - 1_000);
const T_DONE_START = DateTime.makeUnsafe("2026-12-23T12:00:00.000Z");
const T_DONE_5S = DateTime.makeUnsafe("2026-12-23T12:00:05.000Z");
const T_DONE_6S = DateTime.makeUnsafe("2026-12-23T12:00:06.000Z");

const RUNNING_WITH_RETRY: ReadonlyArray<ParallelBranchModel> = [
  {
    id: "run-1",
    subagentId: NodeId.make("sub-run-1"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("child-1"),
    providerInstanceId: ProviderInstanceId.make("claude-default"),
    driver: ProviderDriverKind.make("claudeAgent"),
    title: "Compare motor torque on climbs",
    status: "running",
    startedAt: T0,
    completedAt: null,
    result: null,
    toolCallCount: 4,
    totalTokens: 5400,
    recentSteps: [
      { id: "r1", kind: "search", label: "Searching mid-drive torque tests", status: "completed" },
      { id: "r2", kind: "read", label: "Reading 6 reviews", status: "running" },
    ],
  },
  {
    id: "run-2",
    subagentId: NodeId.make("sub-run-2"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("child-2"),
    providerInstanceId: ProviderInstanceId.make("codex-default"),
    driver: ProviderDriverKind.make("codex"),
    title: "Check real-world battery range",
    status: "running",
    startedAt: T1,
    completedAt: null,
    result: null,
    toolCallCount: 3,
    totalTokens: 4800,
    recentSteps: [
      { id: "r3", kind: "search", label: "Searching owner range reports", status: "completed" },
      { id: "r4", kind: "retry", label: "Rate limited, retrying", status: "retrying" },
    ],
  },
  {
    id: "run-3",
    subagentId: NodeId.make("sub-run-3"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("child-3"),
    providerInstanceId: ProviderInstanceId.make("claude-default"),
    driver: ProviderDriverKind.make("claudeAgent"),
    title: "Find prices and warranty terms",
    status: "running",
    startedAt: T0,
    completedAt: null,
    result: null,
    toolCallCount: 2,
    totalTokens: 2900,
    recentSteps: [
      { id: "r5", kind: "web", label: "Searching 5 retailers", status: "completed" },
      { id: "r6", kind: "thinking", label: "Comparing prices", status: "running" },
    ],
  },
];

const MIXED_PROGRESS: ReadonlyArray<ParallelBranchModel> = [
  {
    ...RUNNING_WITH_RETRY[0]!,
    id: "mix-1",
    status: "completed",
    startedAt: T_MIX_START,
    completedAt: T_MIX_END,
    result: "3 bikes over 80 Nm",
    recentSteps: [
      { id: "m1", kind: "search", label: "Searching mid-drive torque tests", status: "completed" },
      { id: "m2", kind: "read", label: "Reading 6 reviews", status: "completed" },
      { id: "m3", kind: "tool", label: "Extracting torque figures", status: "completed" },
    ],
  },
  {
    ...RUNNING_WITH_RETRY[1]!,
    id: "mix-2",
    status: "running",
    toolCallCount: 5,
    totalTokens: 6900,
    recentSteps: [
      { id: "m4", kind: "search", label: "Searching owner range reports", status: "completed" },
      { id: "m5", kind: "retry", label: "Retried after rate limit", status: "completed" },
      { id: "m6", kind: "read", label: "Reading 4 long-term tests", status: "completed" },
      { id: "m7", kind: "thinking", label: "Estimating range for 30 km a day", status: "running" },
    ],
  },
  {
    ...RUNNING_WITH_RETRY[2]!,
    id: "mix-3",
    status: "completed",
    startedAt: T_MIX_START,
    completedAt: T_MIX_END,
    result: "Best price $1,849",
    toolCallCount: 4,
    totalTokens: 4300,
    recentSteps: [
      { id: "m8", kind: "web", label: "Searching 5 retailers", status: "completed" },
      { id: "m9", kind: "read", label: "Reading warranty terms", status: "completed" },
    ],
  },
];

const ALL_DONE_FLEET: ReadonlyArray<ParallelBranchModel> = [
  {
    id: "done-1",
    subagentId: NodeId.make("sub-done-1"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("child-d1"),
    providerInstanceId: ProviderInstanceId.make("claude-default"),
    driver: ProviderDriverKind.make("claudeAgent"),
    title: "Audit server auth & token refresh",
    status: "completed",
    startedAt: T_DONE_START,
    completedAt: T_DONE_5S,
    result:
      "Updated 2 token guards · all 14 tests green\nSWARM_OK 0123456789abcdef0123456789abcdef01234567",
    toolCallCount: 6,
    totalTokens: 6400,
    swarm: {
      id: "fleet-batch-1",
      goal: "Harden OAuth refresh & subagent telemetry",
      count: 3,
      index: 0,
      projectId: ProjectId.make("proj-botvis"),
      projectName: "botvis",
      role: "worker",
      base: "main",
      branch: "fleet/auth",
      checkoutKey: "wt-1",
    },
    recentSteps: [
      { id: "d1", kind: "search", label: "Searching OAuth token handlers", status: "completed" },
      { id: "d2", kind: "edit", label: "Editing AccountAutoSwitchService.ts", status: "completed" },
      {
        id: "d3",
        kind: "command",
        label: "vp test run AccountAutoSwitchService.test.ts",
        status: "completed",
      },
    ],
  },
  {
    id: "done-2",
    subagentId: NodeId.make("sub-done-2"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("child-d2"),
    providerInstanceId: ProviderInstanceId.make("codex-default"),
    driver: ProviderDriverKind.make("codex"),
    title: "Add recentSteps projection to contracts",
    status: "completed",
    startedAt: T_DONE_START,
    completedAt: T_DONE_6S,
    result: "Added OrchestrationV2SubagentStep schema + projection merge",
    toolCallCount: 5,
    totalTokens: 5900,
    swarm: {
      id: "fleet-batch-1",
      goal: "Harden OAuth refresh & subagent telemetry",
      count: 3,
      index: 1,
      projectId: ProjectId.make("proj-botvis"),
      projectName: "botvis",
      role: "worker",
      base: "main",
      branch: "fleet/contracts",
      checkoutKey: "wt-2",
    },
    recentSteps: [
      { id: "d4", kind: "edit", label: "Editing orchestrationV2.ts", status: "completed" },
      { id: "d5", kind: "edit", label: "Editing subagentSteps.ts", status: "completed" },
    ],
  },
  {
    id: "done-3",
    subagentId: NodeId.make("sub-done-3"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("child-d3"),
    providerInstanceId: ProviderInstanceId.make("claude-default"),
    driver: ProviderDriverKind.make("claudeAgent"),
    title: "Verify light & dark theme contrast",
    status: "completed",
    startedAt: T_DONE_START,
    completedAt: T_DONE_5S,
    result: "Verified 2x Retina captures across light & dark palettes",
    toolCallCount: 4,
    totalTokens: 5300,
    swarm: {
      id: "fleet-batch-1",
      goal: "Harden OAuth refresh & subagent telemetry",
      count: 3,
      index: 2,
      projectId: ProjectId.make("proj-botvis"),
      projectName: "botvis",
      role: "research",
      base: "main",
      branch: "main",
      checkoutKey: "root",
    },
    recentSteps: [
      {
        id: "d6",
        kind: "read",
        label: "Inspecting ParallelSubagentRunCard.tsx",
        status: "completed",
      },
    ],
  },
];

const PARALLEL_DISPATCHED_SESSIONS: ReadonlyArray<ParallelBranchModel> = [
  {
    id: "sess-1",
    subagentId: NodeId.make("sub-sess-1"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("botvis:task:task-1"),
    providerInstanceId: ProviderInstanceId.make("claude-default"),
    driver: ProviderDriverKind.make("claudeAgent"),
    title: "检查线上 SEO 收录与 Sitemap",
    prompt:
      "巡检 imgto.link 近 7 天 GSC 收录波动、检查 sitemap.xml 与 robots.txt 是否存在异常，并给出可执行修复建议。",
    modelLabel: "claude-sonnet-4-6",
    targetLabel: "imgto-web",
    targetKind: "project",
    status: "completed",
    startedAt: T_MIX_START,
    completedAt: T_MIX_END,
    result:
      "已检查 42 个页面，Sitemap 正常，发现 2 条 404 内链待修复\n\n详情清单：\n1. /blog/old-compress -> 建议 301 重定向至 /tools/compress\n2. /docs/legacy-api -> 建议更新导航链接",
    toolCallCount: 5,
    totalTokens: 6100,
    recentSteps: [
      {
        id: "ps1",
        kind: "search",
        label: "Checking sitemap.xml & robots.txt",
        status: "completed",
      },
      { id: "ps2", kind: "web", label: "Auditing GSC indexation coverage", status: "completed" },
      {
        id: "ps3",
        kind: "read",
        label: "Scanning internal links in src/pages",
        status: "completed",
      },
    ],
  },
  {
    id: "sess-2",
    subagentId: NodeId.make("sub-sess-2"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("botvis:conv:conv-2"),
    providerInstanceId: ProviderInstanceId.make("codex-default"),
    driver: ProviderDriverKind.make("codex"),
    title: "整理本周社媒推广复盘与下周排期",
    prompt: "汇总 X 与小红书本周发布数据，输出下周 3 条高优先级选题。",
    modelLabel: "gpt-5.4",
    targetLabel: "content-ops",
    targetKind: "bot",
    status: "running",
    startedAt: T1,
    completedAt: null,
    result: null,
    toolCallCount: 3,
    totalTokens: 4200,
    recentSteps: [
      {
        id: "ps4",
        kind: "tool",
        label: "Querying PAH channel analytics digest",
        status: "completed",
      },
      {
        id: "ps5",
        kind: "thinking",
        label: "Drafting next week content schedule",
        status: "running",
      },
    ],
  },
  {
    id: "sess-3",
    subagentId: NodeId.make("sub-sess-3"),
    threadId: ThreadId.make("thread-parent"),
    childThreadId: ThreadId.make("botvis:task:task-3"),
    providerInstanceId: ProviderInstanceId.make("claude-default"),
    driver: ProviderDriverKind.make("claudeAgent"),
    title: "验证 OAuth 刷新与错误兜底测试",
    prompt: "补充并运行 OAuth 刷新边界用例。",
    modelLabel: "claude-sonnet-4-6",
    targetLabel: "botvis",
    targetKind: "project",
    status: "completed",
    startedAt: T_MIX_START,
    completedAt: T_MIX_END,
    result: "14 个测试全部通过，覆盖并发刷新竞态与 401 回退",
    toolCallCount: 4,
    totalTokens: 5100,
    recentSteps: [
      {
        id: "ps6",
        kind: "edit",
        label: "Editing AccountAutoSwitchService.test.ts",
        status: "completed",
      },
      {
        id: "ps7",
        kind: "command",
        label: "vp test run AccountAutoSwitchService.test.ts",
        status: "completed",
      },
    ],
  },
];

const noop = () => {};

const STATES: ReadonlyArray<UiState> = [
  {
    name: "3 parallel agents working (with rate-limit retry)",
    render: () => (
      <div className="p-3">
        <ParallelSubagentRunCard
          branches={RUNNING_WITH_RETRY}
          canStop
          onStopAll={noop}
          onOpenThread={noop}
        />
      </div>
    ),
  },
  {
    name: "2 auto-collapsed with green outcomes + 1 still running",
    render: () => (
      <div className="p-3">
        <ParallelSubagentRunCard
          branches={MIXED_PROGRESS}
          canStop
          onStopAll={noop}
          onOpenThread={noop}
        />
      </div>
    ),
  },
  {
    name: "Multi-session Bot & Project dispatch (hidden from project sidebar)",
    render: () => (
      <div className="p-3">
        <ParallelSubagentRunCard
          branches={PARALLEL_DISPATCHED_SESSIONS}
          presentation="sessions"
          goalLabel="多项目巡检与运营周报并行调度"
          canStop
          onStopAll={noop}
          onOpenThread={noop}
        />
      </div>
    ),
  },
  {
    name: "All completed Fleet run (auto-collapsed outcomes + Fleet Board)",
    render: () => (
      <div className="p-3">
        <ParallelSubagentRunCard
          branches={ALL_DONE_FLEET}
          onOpenThread={noop}
          onOpenFleetBoard={noop}
        />
      </div>
    ),
  },
];

const DETAIL_DIALOG_STATES: ReadonlyArray<UiState> = [
  {
    name: "In-place child session detail dialog (full prompt, steps, output & Open chat)",
    render: () => (
      <div className="p-3" data-popup-host="">
        <ParallelSubagentRunCard
          branches={PARALLEL_DISPATCHED_SESSIONS}
          presentation="sessions"
          goalLabel="多项目巡检与运营周报并行调度"
          canStop
          onStopAll={noop}
          onOpenThread={noop}
        />
      </div>
    ),
    setup: () => () => undefined,
    settle: async (cell) => {
      const btn = cell.querySelector<HTMLButtonElement>(
        'button[aria-label*="检查线上 SEO 收录与 Sitemap"]',
      );
      if (btn) {
        await userEvent.click(btn);
        const popup = await vi.waitFor(() => {
          const found = [
            ...document.querySelectorAll<HTMLElement>('[data-slot="dialog-popup"]'),
          ].find((el) => !el.closest("[data-ui-states-sheet]"));
          if (!found) throw new Error("detail dialog not open");
          return found;
        });
        const host = cell.querySelector<HTMLElement>("[data-popup-host]");
        if (host) {
          const clone = popup.cloneNode(true) as HTMLElement;
          clone.style.position = "relative";
          clone.style.transform = "none";
          clone.style.opacity = "1";
          clone.style.maxWidth = "100%";
          host.replaceChildren(clone);
        }
      }
    },
  },
];

it("parallel-subagent-run", async () => {
  await captureUiStateSheet(
    "parallel-subagent-run",
    [{ title: "Chat timeline (640px)", states: STATES }],
    { cellWidth: 640 },
  );
});

it("parallel-subagent-detail", async () => {
  await captureUiStateSheet(
    "parallel-subagent-detail",
    [{ title: "In-place detail dialog (720px)", states: DETAIL_DIALOG_STATES }],
    { cellWidth: 720 },
  );
});
