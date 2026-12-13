import { RegistryContext } from "@effect/atom-react";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { refreshProviderUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId, ProviderInstanceId, UsageLimitsReport } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { useContext, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useNowMinuteMs } from "../../lib/clock";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useBotvisMobileText } from "../botvis/i18n";
import { AccountLimits, ResetCredits } from "../usage/UsageLimitsSection";
import { refreshEnvironmentLimits } from "../usage/usageLimitsRefresh";

export function ComposerUsageLimits({
  report,
  environmentId,
  selectedInstanceId,
  maxHeight,
  onClose,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  readonly selectedInstanceId?: ProviderInstanceId;
  readonly maxHeight: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const tBotvis = useBotvisMobileText();
  const registry = useContext(RegistryContext);
  const nowMinuteMs = useNowMinuteMs();
  const parsedCreatedAt = Date.parse(report.createdAt);
  const now = Number.isFinite(parsedCreatedAt)
    ? Math.max(parsedCreatedAt, nowMinuteMs)
    : nowMinuteMs;
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  const orderedAccounts =
    selectedInstanceId !== undefined && report.accounts.length > 1
      ? [
          ...report.accounts.filter((account) => account.instanceId === selectedInstanceId),
          ...report.accounts.filter((account) => account.instanceId !== selectedInstanceId),
        ]
      : report.accounts;

  const handleRefresh = () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    const instanceIds = [
      ...new Set([
        ...(selectedInstanceId ? [selectedInstanceId] : []),
        ...orderedAccounts.flatMap((account) => (account.instanceId ? [account.instanceId] : [])),
      ]),
    ];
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
        : refreshEnvironmentLimits(registry, environmentId);
    void work.finally(() => {
      refreshingRef.current = false;
      setRefreshing(false);
    });
  };

  const actions = (
    <View className="-me-1 flex-row items-center gap-1">
      <Pressable
        accessibilityLabel={gt("Refresh")}
        accessibilityRole="button"
        disabled={refreshing}
        hitSlop={10}
        onPress={handleRefresh}
        className="p-1 active:opacity-60"
      >
        {refreshing ? (
          <ActivityIndicator size="small" />
        ) : (
          <SymbolView
            name="arrow.clockwise"
            size={13}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        )}
      </Pressable>
      <Pressable
        accessibilityLabel={gt("Dismiss usage limits")}
        accessibilityRole="button"
        hitSlop={12}
        onPress={onClose}
        className="p-1 active:opacity-60"
      >
        <SymbolView
          name="xmark"
          size={14}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
  return (
    <View className="overflow-hidden rounded-[20px] border-continuous bg-card">
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ maxHeight }}>
        {orderedAccounts.map((account, index) => {
          const resetCreditInput =
            account.resetCreditInput ??
            (account.instanceId ? { instanceId: account.instanceId } : undefined);
          const driverLabel = providerClients.get(account.driver)?.label ?? account.driver;
          const isCurrent =
            orderedAccounts.length > 1 &&
            selectedInstanceId !== undefined &&
            account.instanceId === selectedInstanceId;
          const detail =
            [isCurrent ? tBotvis("Current", "当前") : undefined, account.plan]
              .filter((part): part is string => Boolean(part))
              .join(" · ") || undefined;
          return (
            <AccountLimits
              key={account.id}
              dense
              first={index === 0}
              driver={account.driver}
              accentColor={account.accentColor}
              label={driverLabel}
              instanceLabel={
                account.instanceId
                  ? account.displayName?.trim() ||
                    (String(account.instanceId) !== String(account.driver)
                      ? account.instanceId
                      : driverLabel)
                  : account.label
              }
              detail={detail}
              limits={account.limits}
              now={now}
              trailing={index === 0 ? actions : undefined}
              footer={
                resetCreditInput && account.limits.resetCredits ? (
                  <ResetCredits
                    dense
                    environmentId={environmentId}
                    input={resetCreditInput}
                    credits={account.limits.resetCredits}
                    now={now}
                  />
                ) : undefined
              }
            />
          );
        })}
        {orderedAccounts.length === 0 ? (
          <View className="flex-row items-center gap-3 px-4 pt-3">
            <Text className="min-w-0 flex-1 text-base text-foreground">
              <T>Usage limits</T>
            </Text>
            {actions}
          </View>
        ) : null}
        {report.notices.map((notice) => (
          <Text
            key={notice}
            className={
              orderedAccounts.length === 0
                ? "px-4 py-3 text-xs text-foreground-muted"
                : "border-t border-border-subtle px-4 py-3 text-xs text-foreground-muted"
            }
          >
            {notice}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}
