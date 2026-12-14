import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { SidebarViewModeToggle } from "./SidebarViewModeToggle";
import { resetSidebarViewModeForTest } from "./sidebarViewMode";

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
