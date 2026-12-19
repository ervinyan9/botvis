import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { AccountQuotaDisplay } from "./accountQuotaSummary";

export function AccountQuotaBadges(props: {
  readonly quota: AccountQuotaDisplay;
  readonly className?: string;
}) {
  const gt = useGT();
  const { quota } = props;
  const showCooldown = quota.rateLimited && !quota.windows.some((window) => window.exhausted);
  const showFallbackLimitReached = quota.exhausted && quota.windows.length === 0 && !showCooldown;

  if (quota.windows.length === 0 && !showCooldown && !showFallbackLimitReached) {
    return null;
  }

  return (
    <View className={cn("flex-row flex-wrap items-center gap-1.5", props.className)}>
      {quota.windows.map((window) => (
        <View
          key={window.key}
          className={cn(
            "rounded-md border px-1.5 py-0.5",
            window.low ? "border-warning-border bg-warning" : "border-border-subtle bg-subtle",
          )}
        >
          <Text
            className={cn(
              "text-xs font-t3-medium tabular-nums",
              window.low ? "text-warning-foreground" : "text-foreground-muted",
            )}
          >
            {window.compactReset
              ? `${window.tag} ${window.remainingPercent}% · ${window.compactReset}`
              : `${window.tag} ${window.remainingPercent}%`}
          </Text>
        </View>
      ))}
      {showCooldown ? (
        <View className="rounded-md border border-warning-border bg-warning px-1.5 py-0.5">
          <Text className="text-xs font-t3-medium tabular-nums text-warning-foreground">
            {quota.rateLimitedCompactReset
              ? `${gt("Cooldown", {
                  $context:
                    "short badge indicating an account is temporarily in rate-limit cooldown",
                })} · ${quota.rateLimitedCompactReset}`
              : gt("Cooldown", {
                  $context:
                    "short badge indicating an account is temporarily in rate-limit cooldown",
                })}
          </Text>
        </View>
      ) : null}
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
