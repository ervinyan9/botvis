import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { SidebarViewModeToggle } from "./SidebarViewModeToggle";
import { resetSidebarViewModeForTest, setSidebarViewUnreadCounts } from "./sidebarViewMode";

it("moves focus with the selected view and advances once per horizontal gesture", async () => {
  resetSidebarViewModeForTest();
  await using screen = await render(
    <ul>
      <SidebarViewModeToggle />
    </ul>,
  );
  const bots = screen.getByTestId("sidebar-view-mode-bots");
  const projects = screen.getByTestId("sidebar-view-mode-projects");
  await userEvent.click(bots);
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(screen.getByTestId("sidebar-view-mode-tasks")).toHaveFocus();
  await userEvent.keyboard("{Home}");
  await expect.element(bots).toHaveFocus();
  const list = screen.getByRole("tablist").element();
  const wheel = (deltaX: number, deltaY: number) =>
    list.dispatchEvent(new WheelEvent("wheel", { deltaX, deltaY, cancelable: true }));
  expect(wheel(10, 80)).toBe(true);
  expect(wheel(20, 0)).toBe(false);
  await expect.element(bots).toHaveAttribute("aria-selected", "true");
  wheel(20, 0);
  wheel(60, 0);
  await expect.element(projects).toHaveAttribute("aria-selected", "true");
  await userEvent.click(bots);
});

it("displays completion progress ratios while work is running and totals once finished", async () => {
  resetSidebarViewModeForTest();
  setSidebarViewUnreadCounts({
    bots: { pendingApproval: 0, running: 1, unread: 2 },
    projects: { pendingApproval: 0, running: 3, unread: 0 },
    tasks: { pendingApproval: 0, running: 0, unread: 4 },
  });
  await using screen = await render(
    <ul>
      <SidebarViewModeToggle />
    </ul>,
  );

  const botsBadge = screen.getByTestId("sidebar-view-mode-bots-badge");
  await expect.element(botsBadge).toHaveTextContent("2/3");
  await expect.element(botsBadge).toHaveAttribute("data-badge-tone", "running");
  await expect.element(botsBadge).toHaveAttribute("data-badge-progress", "true");
  await expect
    .element(screen.getByTestId("sidebar-view-mode-bots"))
    .toHaveAttribute("aria-label", "Bot, 2 completed · 1 running");

  const projectsBadge = screen.getByTestId("sidebar-view-mode-projects-badge");
  await expect.element(projectsBadge).toHaveTextContent("0/3");
  await expect.element(projectsBadge).toHaveAttribute("data-badge-tone", "running");
  await expect.element(projectsBadge).toHaveAttribute("data-badge-progress", "true");

  const tasksBadge = screen.getByTestId("sidebar-view-mode-tasks-badge");
  await expect.element(tasksBadge).toHaveTextContent("4");
  await expect.element(tasksBadge).toHaveAttribute("data-badge-tone", "unread");
  expect(tasksBadge.element().getAttribute("data-badge-progress")).toBeNull();

  resetSidebarViewModeForTest();
});
