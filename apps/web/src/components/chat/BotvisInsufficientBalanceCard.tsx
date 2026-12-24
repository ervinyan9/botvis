import { useBotvisStore } from "@botvis/web";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { ArrowLeftRightIcon, CoinsIcon, RotateCcwIcon } from "lucide-react";

import { ErrorDetails } from "~/components/errors/ErrorDetails";
import { useBotvisAccountBalance } from "../../state/botvisAccountBalance";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { TimelineRowTimestamp } from "./TimelineRowParts";

export interface BotvisInsufficientBalanceCardProps {
  readonly createdAt: string;
  readonly timestampFormat: TimestampFormat;
  readonly modelLabel: string | null;
  readonly technicalDetail: string;
  readonly visibility: string | undefined;
  readonly canRetry: boolean;
  readonly hasActions: boolean;
  readonly onTopUpCredits: () => void;
  readonly onSwitchModel: () => void;
  readonly onRetry: () => void;
}

export function BotvisInsufficientBalanceCard({
  createdAt,
  timestampFormat,
  modelLabel,
  technicalDetail,
  visibility,
  canRetry,
  hasActions,
  onTopUpCredits,
  onSwitchModel,
  onRetry,
}: BotvisInsufficientBalanceCardProps) {
  const gt = useGT();
  const { accountSummary, activeEnvironmentId } = useBotvisStore();
  const hasStoreWallet = Boolean(accountSummary?.connected && accountSummary.wallet);
  const { account: liveAccount } = useBotvisAccountBalance(activeEnvironmentId ?? null, {
    enabled: Boolean(activeEnvironmentId) && !hasStoreWallet,
    pollIntervalMs: 0,
  });
  const resolvedAccount = hasStoreWallet ? accountSummary : liveAccount;
  const walletBalance =
    resolvedAccount?.connected && resolvedAccount.wallet
      ? resolvedAccount.wallet.balanceCredits
      : null;

  return (
    <div
      data-v2-item-type="error"
      data-v2-item-visibility={visibility}
      data-testid="botvis-insufficient-balance-card"
      className="my-1.5 rounded-xl border border-warning/35 bg-warning-surface px-4 py-3.5 shadow-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-warning/15 text-warning-foreground">
            <CoinsIcon className="size-4" aria-hidden />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold text-foreground">
                <T>Botvis official credits balance is insufficient</T>
              </span>
              {modelLabel ? (
                <Badge variant="outline" size="sm">
                  {modelLabel}
                </Badge>
              ) : null}
              {walletBalance !== null ? (
                <Badge variant="warning" size="sm" data-testid="botvis-balance-card-wallet-badge">
                  {gt("Balance: {balance} credits", {
                    balance: walletBalance.toLocaleString(),
                  })}
                </Badge>
              ) : null}
            </div>

            <p className="text-xs leading-relaxed text-foreground/80">
              {gt(
                "This Botvis official model paused because your account credits are insufficient. You can top up credits right here and resume immediately, or switch to another model to keep working.",
              )}
            </p>
          </div>
        </div>

        <TimelineRowTimestamp
          createdAt={createdAt}
          timestampFormat={timestampFormat}
          alwaysVisible
        />
      </div>

      {hasActions ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 ps-9.5">
          <Button
            type="button"
            size="xs"
            variant="default"
            data-testid="botvis-balance-topup-btn"
            onClick={onTopUpCredits}
          >
            <CoinsIcon className="size-3.5" aria-hidden />
            <T>Top up credits</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-testid="botvis-balance-switch-model-btn"
            onClick={onSwitchModel}
          >
            <ArrowLeftRightIcon className="size-3.5" aria-hidden />
            <T>Switch model</T>
          </Button>
          {canRetry ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              data-testid="botvis-balance-retry-btn"
              onClick={onRetry}
            >
              <RotateCcwIcon className="size-3.5" aria-hidden />
              <T>Retry</T>
            </Button>
          ) : null}
        </div>
      ) : null}

      {technicalDetail ? (
        <div className="mt-2.5 ps-9.5">
          <ErrorDetails detail={technicalDetail} />
        </div>
      ) : null}
    </div>
  );
}
