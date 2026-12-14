import { useMemo } from "react";

import { useOptionalSettingsScope } from "../../../../apps/web/src/components/settings/SettingsScopeContext.tsx";
import { useResolvedActiveHostEnvironmentId } from "../../../../apps/web/src/state/activeHost.ts";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { createComputerUseWebRpcClient } from "../rpc/computerUseRpcClient.ts";

/** The browser and computer-use settings API for the active settings target environment. */
export function useComputerUseApi() {
  const settingsScope = useOptionalSettingsScope();
  const activeHostEnvironmentId = useResolvedActiveHostEnvironmentId();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId =
    settingsScope?.environment?.environmentId ??
    settingsScope?.targetEnvironment?.environmentId ??
    activeHostEnvironmentId ??
    primaryEnvironmentId;
  return useMemo(
    () => (environmentId === null ? undefined : createComputerUseWebRpcClient(environmentId)),
    [environmentId],
  );
}

export function parseLines(value: string): string[] {
  return value
    .split(/\r?\n/u)
    .map((entry) => entry.trim())
    .filter(Boolean);
}
