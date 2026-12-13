import * as Application from "expo-application";
import Constants from "expo-constants";
import { useUpdates } from "expo-updates";
import { useGT } from "gt-react-native";

import { clampProgress } from "../../components/ui/Progress.types";
import { getAppUpdateStatus, isAppUpdateCheckAvailable } from "./app-updates";

export function useAppUpdateStatus() {
  const gt = useGT();
  const update = useUpdates();
  const status = getAppUpdateStatus(isAppUpdateCheckAvailable(), update);
  const progress = clampProgress(update.downloadProgress);
  const percent = progress === undefined ? null : Math.round(progress * 100);
  const labels = {
    disabled: gt("Updates unavailable"),
    idle: gt("Not checked yet"),
    checking: gt("Checking…"),
    downloading: percent === null ? gt("Downloading…") : gt("Downloading {percent}%", { percent }),
    restarting: gt("Restarting…"),
    ready: gt("Update ready"),
    failed: gt("Update failed"),
    available: gt("Update available"),
    current: gt("OTA updates are current"),
  };
  const config = Constants.expoConfig;
  const variant = config?.extra?.appVariant;
  const version =
    config?.version ??
    (update.currentlyRunning.isEmbeddedLaunch ? Application.nativeApplicationVersion : null);
  const versionLabel = version ? `v${version}` : gt("Unavailable");
  return {
    versionLabel:
      typeof variant === "string" && variant !== "production"
        ? `${versionLabel} · ${variant}`
        : versionLabel,
    status,
    statusLabel: labels[status],
    lastChecked: update.lastCheckForUpdateTimeSinceRestart,
    progress,
  };
}
