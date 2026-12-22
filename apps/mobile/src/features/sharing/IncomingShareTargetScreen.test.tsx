import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { BotRosterItem } from "../botvis/types";
import type { IncomingShareDraft } from "./incoming-share-model";

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-bot-1");

const zipShare: IncomingShareDraft = {
  schemaVersion: 1,
  id: "share-zip-1",
  createdAt: "2026-12-22T11:00:00.000Z",
  text: "",
  attachments: [
    {
      id: "share-zip-1-file-0",
      type: "file",
      name: "gettoken-switch-diagnostics-20261222-104950.zip",
      mimeType: "application/zip",
      sizeBytes: 56320,
      fileUri: "file:///cache/gettoken-switch-diagnostics-20261222-104950.zip",
    },
  ],
  warnings: [],
};

const sampleBot: BotRosterItem = {
  id: "bot-ops",
  name: "Ops Bot",
  role: "worker",
  customRoleLabel: null,
  avatar: "cloud:blue",
  description: "Diagnostics assistant",
  enabled: true,
  unread: 0,
  needsAction: 0,
  approvals: 0,
  running: 0,
  waiting: 0,
  lastRunStatus: null,
  lastCompletedAt: null,
  lastReadAt: null,
  chatIntro: null,
};

const harness = vi.hoisted(() => ({
  navigation: {
    goBack: vi.fn(),
    getParent: () => undefined,
    canGoBack: () => true,
    dispatch: vi.fn(),
  },
  selectDetail: vi.fn(),
  deliverIncomingShareToThread: vi.fn(),
  discardIncomingShare: vi.fn(),
  openLatestOrCreateBotConversation: vi.fn(),
  startNewBotConversation: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: (props: {
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      disabled={props.disabled === true}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("gt-react-native", () => ({
  useMessages: () => (text: string) => text,
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: {
    replace: (name: string, params?: object) => ({ type: "REPLACE", name, params }),
  },
  useNavigation: () => harness.navigation,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: { title: string; subtitle?: string; onBack?: () => void }) => (
    <div>
      <h1>{props.title}</h1>
      {props.subtitle ? <p>{props.subtitle}</p> : null}
      <button aria-label="Back" onClick={props.onBack}>
        Back
      </button>
    </div>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; onPress?: () => void }) => (
    <button onClick={props.onPress}>{props.label}</button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/NavigationRow", () => ({
  NavigationRow: (props: { title: string; disabled?: boolean; onPress?: () => void }) => (
    <button aria-label={props.title} disabled={props.disabled === true} onClick={props.onPress}>
      {props.title}
    </button>
  ),
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("../botvis/BotvisMobileBotAvatar", () => ({ BotvisMobileBotAvatar: () => null }));
vi.mock("../botvis/i18n", () => ({
  localizeBuiltInBotDescription: (text: string) => text,
  resolveBotRoleLabel: () => "Worker",
  useBotvisMobileText: () => (en: string) => en,
}));
vi.mock("../botvis/state", () => ({
  usePrimaryBotvisEnvironment: () => ({
    environmentId,
    label: "Mac",
    isConnected: true,
    isConnecting: false,
    hasConnections: true,
    environments: [],
  }),
  useBotvisWorkspaceSnapshot: () => ({
    bots: [sampleBot],
    conversations: [],
    projects: [],
    schedules: [],
    occurrences: [],
    isLoading: false,
    isRefreshing: false,
    error: null,
  }),
  useBotvisMobileSidebarPreferences: () => ({
    pinnedBotIds: [],
    layout: { groups: [], botGroupById: {}, botOrder: [] },
    updatedAt: "",
  }),
  useOpenBotConversation: () => ({
    openingBotId: null,
    openLatestOrCreateBotConversation: harness.openLatestOrCreateBotConversation,
    startNewBotConversation: harness.startNewBotConversation,
    openExistingConversation: vi.fn(),
  }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => harness.selectDetail,
}));
vi.mock("./IncomingShareProvider", () => ({
  deliverIncomingShareToThread: harness.deliverIncomingShareToThread,
  discardIncomingShare: harness.discardIncomingShare,
  useIncomingShare: () => ({
    getShare: (id: string) => (id === zipShare.id ? zipShare : null),
    isLoading: false,
  }),
}));

import { IncomingShareTargetScreen } from "./IncomingShareTargetScreen";

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.navigation.goBack.mockReset();
  harness.navigation.dispatch.mockReset();
  harness.selectDetail.mockReset();
  harness.deliverIncomingShareToThread.mockReset();
  harness.discardIncomingShare.mockReset();
  harness.openLatestOrCreateBotConversation.mockReset();
  harness.startNewBotConversation.mockReset();
});

describe("IncomingShareTargetScreen", () => {
  it("routes to NewTaskProject without discarding when user chooses Start new session", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    act(() =>
      root.render(
        <IncomingShareTargetScreen route={{ params: { incomingShareId: zipShare.id } } as never} />,
      ),
    );

    expect(container.textContent).toContain("gettoken-switch-diagnostics-20261222-104950.zip");
    const newSessionButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Start new session"]',
    );
    expect(newSessionButton).not.toBeNull();

    act(() => newSessionButton!.click());

    expect(harness.navigation.dispatch).toHaveBeenCalledWith({
      type: "REPLACE",
      name: "NewTaskProject",
      params: { incomingShareId: zipShare.id },
    });
    expect(harness.discardIncomingShare).not.toHaveBeenCalled();
  });

  it("opens the selected Bot conversation and delivers the zip file into its thread", async () => {
    harness.openLatestOrCreateBotConversation.mockResolvedValue({
      environmentId,
      threadId,
      conversation: { id: "conv-1" },
    });
    harness.deliverIncomingShareToThread.mockResolvedValue(undefined);

    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    act(() =>
      root.render(
        <IncomingShareTargetScreen route={{ params: { incomingShareId: zipShare.id } } as never} />,
      ),
    );

    const botButton = container.querySelector<HTMLButtonElement>('[aria-label="Ops Bot"]');
    expect(botButton).not.toBeNull();

    await act(async () => {
      botButton!.click();
    });

    expect(harness.openLatestOrCreateBotConversation).toHaveBeenCalledWith(sampleBot);
    expect(harness.deliverIncomingShareToThread).toHaveBeenCalledWith({
      shareId: zipShare.id,
      environmentId,
      threadId,
    });
    expect(harness.selectDetail).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId, threadId },
    });
    expect(harness.discardIncomingShare).not.toHaveBeenCalled();
  });

  it("discards the unchosen share when backing out so reopening the same file works", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    act(() =>
      root.render(
        <IncomingShareTargetScreen route={{ params: { incomingShareId: zipShare.id } } as never} />,
      ),
    );

    const backButton = container.querySelector<HTMLButtonElement>('[aria-label="Back"]');
    act(() => backButton!.click());

    expect(harness.discardIncomingShare).toHaveBeenCalledWith(zipShare.id);
    expect(harness.navigation.goBack).toHaveBeenCalledTimes(1);
  });
});
