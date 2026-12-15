import { EnvironmentId, type OrchestrationV2Subagent } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { FleetBoard } from "./FleetBoard";
import { swarmBatches } from "./fleet";

it("keeps expanded assignments open through a live update in a narrow board", async () => {
  const board = (complete: boolean) => {
    const tasks = ["Web", "API"].map(
      (title, index) =>
        ({
          id: title,
          title,
          prompt: "Inspect " + title,
          result: complete ? "Checked " + title + "\nSWARM_OK" : null,
          status: complete ? "completed" : "running",
          swarm: {
            id: "wave",
            index,
            count: 2,
            goal: "Review changes",
            role: "research",
            projectName: "demo",
            branch: "",
          },
        }) as OrchestrationV2Subagent,
    );
    return (
      <div style={{ width: 280 }}>
        <FleetBoard environmentId={EnvironmentId.make("local")} batches={swarmBatches(tasks)} />
      </div>
    );
  };
  await using screen = await render(board(false));
  await screen.getByText("Web", { exact: true }).click();
  await expect.element(screen.getByText("Inspect Web")).toBeVisible();
  await screen.rerender(board(true));
  await expect.element(screen.getByText("Checked Web")).toBeVisible();
  await expect.element(screen.getByRole("status")).toHaveTextContent("Completed");
  const panel = screen.container.querySelector("section")!;
  expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
});
