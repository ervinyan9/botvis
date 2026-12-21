import "../index.css";
import type { ComponentProps } from "react";
import { BotConversationTabBar } from "@botvis/web";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";

type TabConversation = ComponentProps<typeof BotConversationTabBar>["conversations"][number];

function makeConversation(id: string, title: string, updatedAt: string): TabConversation {
  return {
    id,
    botId: "bot-1",
    title,
    scope: "bot",
    projectId: null,
    createdAt: updatedAt,
    updatedAt,
  };
}

it("keeps all eligible tabs visible when width permits and auto-hides oldest read tabs only on overflow", async () => {
  const conversations = [
    makeConversation("conv-old", "Older read discussion", "2026-12-16T08:00:00.000Z"),
    makeConversation("conv-mid", "Recent read discussion", "2026-12-17T10:00:00.000Z"),
    makeConversation("conv-cos", "二、关于“直接把 COS 创建到缓存目录”", "2026-12-18T09:00:00.000Z"),
    makeConversation("conv-unread", "你先粗略地去测算一下成本和周期", "2026-12-18T11:00:00.000Z"),
  ];
  const statuses = new Map<string, "unread">([["conv-unread", "unread"]]);

  const baseProps = {
    conversations,
    hiddenConversations: [],
    selectedConversationId: "conv-cos",
    isDraftConversation: true,
    conversationStatusById: statuses,
    onSelectConversation: vi.fn(),
    onCloseConversation: vi.fn(),
    onOpenNewChat: vi.fn(),
    onCloseNewChat: vi.fn(),
  };

  await using screen = await render(
    <div style={{ width: "1100px", display: "flex" }}>
      <BotConversationTabBar {...baseProps} />
    </div>,
    // Pure tab strip layout test without route navigation.
    { router: false },
  );

  // Wide container fits all 4 conversations plus the active draft tab with no overflow menu.
  await expect.element(screen.getByRole("tab", { name: "Older read discussion" })).toBeVisible();
  await expect.element(screen.getByRole("tab", { name: "Recent read discussion" })).toBeVisible();
  await expect
    .element(screen.getByRole("tab", { name: "二、关于“直接把 COS 创建到缓存目录”" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("tab", { name: /你先粗略地去测算一下成本和周期/ }))
    .toBeVisible();
  await expect.element(screen.getByRole("tab", { name: "New Chat" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "All conversation tabs" }))
    .not.toBeInTheDocument();

  // Medium width cannot fit all 5 tabs: auto-hides the oldest read tabs while keeping priority tabs + the most recent read tab.
  await screen.rerender(
    <div style={{ width: "620px", display: "flex" }}>
      <BotConversationTabBar {...baseProps} />
    </div>,
  );

  await expect
    .element(screen.getByRole("tab", { name: /你先粗略地去测算一下成本和周期/ }))
    .toBeVisible();
  await expect.element(screen.getByRole("tab", { name: "New Chat" })).toBeVisible();
  await expect
    .element(screen.getByRole("tab", { name: "二、关于“直接把 COS 创建到缓存目录”" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("tab", { name: "Older read discussion" }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("tab", { name: "Recent read discussion" }))
    .not.toBeInTheDocument();

  const menuButton = screen.getByRole("button", { name: "All conversation tabs" });
  await expect.element(menuButton).toBeVisible();
  await expect.element(menuButton).toHaveTextContent("2");
  await userEvent.click(menuButton);
  await expect.element(page.getByRole("button", { name: "Older read discussion" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Recent read discussion" })).toBeVisible();

  // Dropdown orders New Chat -> unread -> read, while the top tab strip keeps its original left-to-right order.
  const menuItemLabels = Array.from(
    document.querySelectorAll<HTMLElement>('[data-slot="popover-close"]'),
    (el) => el.textContent?.trim() ?? "",
  );
  expect(menuItemLabels).toEqual([
    "New Chat",
    "你先粗略地去测算一下成本和周期",
    "二、关于“直接把 COS 创建到缓存目录”",
    "Recent read discussion",
    "Older read discussion",
  ]);
  await userEvent.keyboard("{Escape}");

  // Narrower width auto-hides all read tabs while preserving the unread and active draft tabs.
  await screen.rerender(
    <div style={{ width: "460px", display: "flex" }}>
      <BotConversationTabBar {...baseProps} />
    </div>,
  );

  await expect
    .element(screen.getByRole("tab", { name: /你先粗略地去测算一下成本和周期/ }))
    .toBeVisible();
  await expect.element(screen.getByRole("tab", { name: "New Chat" })).toBeVisible();
  await expect
    .element(screen.getByRole("tab", { name: "二、关于“直接把 COS 创建到缓存目录”" }))
    .not.toBeInTheDocument();
  await expect.element(menuButton).toHaveTextContent("3");

  // Widening back restores all auto-hidden tabs and drops the overflow menu.
  await screen.rerender(
    <div style={{ width: "1100px", display: "flex" }}>
      <BotConversationTabBar {...baseProps} />
    </div>,
  );

  await expect.element(screen.getByRole("tab", { name: "Older read discussion" })).toBeVisible();
  await expect.element(screen.getByRole("tab", { name: "Recent read discussion" })).toBeVisible();
  await expect
    .element(screen.getByRole("tab", { name: "二、关于“直接把 COS 创建到缓存目录”" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "All conversation tabs" }))
    .not.toBeInTheDocument();

  // When all open tabs fit and only read/idle history exists, show the history trigger without a count badge.
  await screen.rerender(
    <div style={{ width: "1100px", display: "flex" }}>
      <BotConversationTabBar
        {...baseProps}
        hiddenConversations={[
          makeConversation("conv-history-1", "Read history 1", "2026-12-15T08:00:00.000Z"),
          makeConversation("conv-history-2", "Read history 2", "2026-12-15T09:00:00.000Z"),
        ]}
      />
    </div>,
  );

  const historyOnlyMenuButton = screen.getByRole("button", { name: "All conversation tabs" });
  await expect.element(historyOnlyMenuButton).toBeVisible();
  await expect.element(historyOnlyMenuButton).toHaveTextContent("");

  // When priority tabs themselves overflow the horizontal viewport, count the clipped/off-screen tabs.
  await screen.rerender(
    <div style={{ width: "460px", display: "flex" }}>
      <BotConversationTabBar
        {...baseProps}
        conversationStatusById={
          new Map<string, "unread">([
            ["conv-old", "unread"],
            ["conv-mid", "unread"],
            ["conv-cos", "unread"],
            ["conv-unread", "unread"],
          ])
        }
      />
    </div>,
  );

  await expect.element(historyOnlyMenuButton).toHaveTextContent("3");
});
