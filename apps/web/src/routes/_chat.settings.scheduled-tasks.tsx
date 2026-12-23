import { SettingsPagePending } from "../components/settings/SettingsPagePending";
import { lazy, Suspense } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { validateScheduledTasksSearch } from "../components/settings/scheduledTasksSettings.logic";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import { hasBotvisFeature } from "../product/ProductSlots";

import { ScheduledTasksSettings } from "../components/settings/ScheduledTasksSettings";

const BotvisSchedulesSettingsPage = lazy(() =>
  import("@botvis/web/schedules").then((module) => ({
    default: module.BotvisSchedulesSettingsPage,
  })),
);

function SettingsScheduledTasksRoute() {
  const target = Route.useSearch();
  const { targetEnvironment, environment } = useSettingsScope();
  if (hasBotvisFeature) {
    return (
      <Suspense fallback={<SettingsPagePending />}>
        <BotvisSchedulesSettingsPage
          initialEnvironmentId={
            target.environmentId ?? targetEnvironment?.environmentId ?? environment?.environmentId
          }
          initialTaskId={target.taskId}
        />
      </Suspense>
    );
  }
  return <ScheduledTasksSettings {...target} />;
}

export const Route = createFileRoute("/_chat/settings/scheduled-tasks")({
  validateSearch: validateScheduledTasksSearch,
  component: SettingsScheduledTasksRoute,
});
