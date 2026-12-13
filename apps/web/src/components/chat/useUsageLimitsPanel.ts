import { msg, useMessages } from "gt-react";
import { m } from "~/i18n/messages";
import { refreshProviderUsageLimits } from "@t3tools/client-runtime/state/usage";
import type {
  EnvironmentId,
  ProviderInstanceId,
  ServerProvider,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { collectProviderUsageLimits, hasProviderUsageLimits } from "@t3tools/shared/usageLimits";
import { useRef, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { usageLimitsBannerItem } from "./ComposerUsageLimits";

/** Keep opened data live. Retain hidden panels during reconnect; clear when quota-spending work resumes. */
export function useUsageLimitsPanel(input: {
  readonly environmentId: EnvironmentId;
  readonly threadKey: string;
  readonly panelKey: string | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providerDriver: ServerProvider["driver"] | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
}) {
  const {
    environmentId,
    threadKey,
    panelKey,
    providerInstanceId,
    providerDriver,
    providers,
    sources,
  } = input;
  const messages = useMessages();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const [panel, setPanel] = useState<{
    readonly key: string;
    readonly threadKey: string;
    readonly now: number;
  } | null>(null);
  if (panel !== null && panelKey !== null && panel.key !== panelKey) {
    setPanel(null);
  }
  const report =
    panel !== null && panelKey !== null && panel.key === panelKey && providerInstanceId !== null
      ? collectProviderUsageLimits(providerInstanceId, providers, sources, panel.now)
      : null;

  const refreshManually = useStableCallback(() => {
    if (refreshingRef.current || !report) return;
    const instanceIds = [
      ...new Set([
        ...(providerInstanceId ? [providerInstanceId] : []),
        ...report.accounts.flatMap((account) => (account.instanceId ? [account.instanceId] : [])),
      ]),
    ];
    refreshingRef.current = true;
    setRefreshing(true);
    const work =
      instanceIds.length > 0
        ? Promise.allSettled(
            instanceIds.map((instanceId) =>
              refreshProviderUsageLimits(
                environmentId,
                instanceId,
                () => refreshProviders({ environmentId, input: { instanceId } }),
                false,
              ),
            ),
          )
        : refreshProviders({ environmentId, input: {} });
    void work.finally(() => {
      refreshingRef.current = false;
      setRefreshing(false);
    });
  });

  const banner =
    report !== null && panel !== null
      ? // A fresh id per opening: the stack keeps the last dismissed id as "exiting".
        usageLimitsBannerItem(
          `usage-limits:${panel.key}:${panel.now}`,
          report,
          environmentId,
          () => setPanel(null),
          messages,
          { onRefresh: refreshManually, isRefreshing: refreshing },
        )
      : null;
  // Intercept /usage-limits only when Limits has selected-provider data.
  const offered =
    providerDriver !== null && hasProviderUsageLimits(providerDriver, providers, sources);

  const open = useStableCallback(() => {
    const now = Date.now();
    const nextReport =
      providerInstanceId !== null && panelKey !== null
        ? collectProviderUsageLimits(providerInstanceId, providers, sources, now)
        : null;
    if (nextReport && panelKey !== null) {
      setPanel({ key: panelKey, threadKey, now });
      if (providerInstanceId !== null) {
        void refreshProviderUsageLimits(
          environmentId,
          providerInstanceId,
          () => refreshProviders({ environmentId, input: { instanceId: providerInstanceId } }),
          true,
        );
      }
      return true;
    }
    setPanel(null);
    toastManager.add({
      type: "info",
      title: m(msg("Usage limits are unavailable for this provider")),
    });
    return false;
  });
  // Async responses may clear only their originating thread's panel.
  const clearFor = useStableCallback((originThreadKey: string) =>
    setPanel((current) =>
      current !== null && current.threadKey === originThreadKey ? null : current,
    ),
  );

  return { banner, offered, open, clearFor };
}
