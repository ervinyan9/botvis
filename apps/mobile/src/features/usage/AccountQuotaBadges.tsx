import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { AccountQuotaDisplay, AccountQuotaWindowBadge } from "./accountQuotaSummary";

function WindowBadgePill(props: {
  readonly window: AccountQuotaWindowBadge;
  readonly compact?: boolean;
}) {
  const { window, compact } = props;
  return (
    <View
      className={cn(
        "rounded-md border px-1.5",
        compact ? "py-px" : "py-0.5",
        window.low ? "border-warning-border bg-warning" : "border-border-subtle bg-subtle",
      )}
    >
      <Text
        className={cn(
          "font-t3-medium tabular-nums",
          compact ? "text-3xs" : "text-xs",
          window.low ? "text-warning-foreground" : "text-foreground-muted",
        )}
      >
        {window.compactReset
          ? `${window.tag} ${window.remainingPercent}% · ${window.compactReset}`
          : `${window.tag} ${window.remainingPercent}%`}
      </Text>
    </View>
  );
}

export function AccountQuotaBadges(props: {
  readonly quota: AccountQuotaDisplay;
  readonly className?: string;
}) {
  const gt = useGT();
  const { quota } = props;
  const hasPools = quota.pools.length > 0;
  const showCooldown = quota.rateLimited && !quota.windows.some((window) => window.exhausted);
  const showFallbackLimitReached =
    quota.exhausted && !hasPools && quota.windows.length === 0 && !showCooldown;

  if (!hasPools && quota.windows.length === 0 && !showCooldown && !showFallbackLimitReached) {
    return null;
  }

  const cooldownBadge = showCooldown ? (
    <View className="self-start rounded-md border border-warning-border bg-warning px-1.5 py-0.5">
      <Text className="text-3xs font-t3-medium tabular-nums text-warning-foreground">
        {quota.rateLimitedCompactReset
          ? `${gt("Cooldown", {
              $context: "short badge indicating an account is temporarily in rate-limit cooldown",
            })} · ${quota.rateLimitedCompactReset}`
          : gt("Cooldown", {
              $context: "short badge indicating an account is temporarily in rate-limit cooldown",
            })}
      </Text>
    </View>
  ) : null;

  if (hasPools) {
    return (
      <View className={cn("gap-1", props.className)}>
        {quota.pools.map((pool) => (
          <View key={pool.pool} className="flex-row items-center gap-1.5">
            <Text
              className={cn(
                "w-[74px] shrink-0 text-3xs",
                pool.active
                  ? "font-t3-semibold text-foreground"
                  : "font-t3-medium text-foreground-muted",
              )}
              numberOfLines={1}
            >
              {pool.label}
            </Text>
            <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1">
              {pool.windows.map((window) => (
                <WindowBadgePill key={`${pool.pool}:${window.key}`} window={window} compact />
              ))}
            </View>
          </View>
        ))}
        {cooldownBadge}
      </View>
    );
  }

  return (
    <View className={cn("flex-row flex-wrap items-center gap-1.5", props.className)}>
      {quota.windows.map((window) => (
        <WindowBadgePill key={window.key} window={window} />
      ))}
      {cooldownBadge}
      {showFallbackLimitReached ? (
        <View className="rounded-md border border-warning-border bg-warning px-1.5 py-0.5">
          <Text className="text-xs font-t3-medium text-warning-foreground">
            {gt("Limit reached")}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
