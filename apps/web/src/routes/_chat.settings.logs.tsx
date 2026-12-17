import { createFileRoute } from "@tanstack/react-router";

import { SystemLogsSettingsPanel } from "../components/settings/SystemLogsSettings";

export const Route = createFileRoute("/_chat/settings/logs")({
  component: SystemLogsSettingsPanel,
});
