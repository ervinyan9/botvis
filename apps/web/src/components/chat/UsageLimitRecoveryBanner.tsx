import { T, msg, useGT } from "gt-react";
import { m, type MessageResolver } from "~/i18n/messages";
import {
  type OrchestrationV2LimitRecovery,
  type OrchestrationV2LimitRecoveryUpdate,
  type RunId,
} from "@t3tools/contracts";
import { errorToastDescription } from "~/components/errors/ErrorDetails";
import { type TimestampFormat } from "@t3tools/contracts/settings";
import { deadlineStore } from "@t3tools/client-runtime/clock";
import { limitRecoveryOwnsSnooze } from "@t3tools/client-runtime/state/thread-execution";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { OpenAI } from "../Icons";
import { ChatGptUsageButton } from "../settings/ChatGptUsageButton";
import { Button, InlineButton } from "../ui/button";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { copyAdminRequest } from "./ThreadErrorBanner";

type RecoveryProps = {
  runId: RunId;
  errorCode: string | null;
  resetAt: string | null;
  stoppedAt: string;
  settled: boolean;
  requestPending: boolean;
  snoozedUntil: string | null;
  recovery: OrchestrationV2LimitRecovery | null;
  timestampFormat: TimestampFormat;
  onChange: (recovery: OrchestrationV2LimitRecoveryUpdate) => Promise<void>;
  autoSwitchEnabled?: boolean;
  onSwitchAccountAndContinue?: (() => Promise<void>) | null;
  onChooseAccount?: (() => void) | null;
};

export function usageLimitRecoveryBannerItem(
  props: RecoveryProps,
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  const {
    runId,
    errorCode,
    resetAt,
    stoppedAt,
    settled,
    requestPending,
    recovery,
    snoozedUntil,
    timestampFormat,
    autoSwitchEnabled = true,
    onSwitchAccountAndContinue,
    onChooseAccount,
  } = props;
  // The server refuses recovery changes while a request is pending.
  const canSchedule =
    !settled && !requestPending && resetAt !== null && Date.parse(resetAt) > Date.parse(stoppedAt);
  const canSwitchAccount = !settled && !requestPending;
  const switchAccountAction = canSwitchAccount ? (onSwitchAccountAndContinue ?? null) : null;
  const chooseAccountAction = canSwitchAccount ? (onChooseAccount ?? null) : null;
  const hasAnyAction = canSchedule || switchAccountAction !== null || chooseAccountAction !== null;
  const resumes =
    canSchedule && recovery?.runId === runId && recovery.resetAt === resetAt && recovery.autoResume;
  const workspaceLimit = errorCode === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE;
  const chatGptLimit = workspaceLimit || errorCode === CHATGPT_USAGE_LIMIT_CODE;
  const recoveryActions = hasAnyAction ? (
    <RecoveryActions
      key={`${runId}:${resetAt ?? "none"}`}
      {...props}
      canSchedule={canSchedule}
      onSwitchAccountAndContinue={switchAccountAction}
      onChooseAccount={chooseAccountAction}
    />
  ) : null;
  const displayAt =
    resumes && resetAt && snoozedUntil && Date.parse(snoozedUntil) > Date.parse(resetAt)
      ? snoozedUntil
      : resetAt;
  const baseResetDescription = displayAt
    ? resumes
      ? resolve(
          msg("Resumes {time}", {
            time: formatUpcomingTimestamp(
              displayAt,
              timestampFormat,
              undefined,
              undefined,
              resolve,
            ),
          }),
        )
      : resolve(
          msg("Resets {time}", {
            time: formatUpcomingTimestamp(
              displayAt,
              timestampFormat,
              undefined,
              undefined,
              resolve,
            ),
          }),
        )
    : resolve(msg("Reset time unavailable; retry manually"));
  const autoSwitchOffNote =
    !autoSwitchEnabled && switchAccountAction !== null ? resolve(msg("Auto-switch is off.")) : null;
  const resetDescription = autoSwitchOffNote
    ? `${baseResetDescription} · ${autoSwitchOffNote}`
    : baseResetDescription;
  if (!chatGptLimit) {
    return {
      id: `usage-limit-recovery:${runId}`,
      variant: "warning",
      group: "environment",
      icon: <GaugeIcon />,
      title: resolve(msg("Usage limit reached")),
      description: resetDescription,
      actions: recoveryActions,
    };
  }
  // OpenAI's partner guidelines specify this ChatGPT notice and its actions.
  return {
    id: `usage-limit-recovery:${runId}`,
    variant: "warning",
    group: "environment",
    icon: <OpenAI aria-hidden="true" />,
    title: resolve(msg("ChatGPT usage limit reached")),
    description: workspaceLimit
      ? resolve(
          msg("You've reached your workspace's limit for using your ChatGPT plan in other apps."),
        )
      : resetDescription,
    actions: (
      <>
        {recoveryActions}
        {workspaceLimit ? (
          <Button size="xs" variant="ghost" onClick={copyAdminRequest}>
            <T>Copy request for admin</T>
          </Button>
        ) : (
          <ChatGptUsageButton size="xs" variant="ghost" />
        )}
      </>
    ),
  };
}

function RecoveryActions({
  runId,
  resetAt,
  recovery,
  snoozedUntil,
  canSchedule,
  onChange,
  onSwitchAccountAndContinue,
  onChooseAccount,
}: RecoveryProps & {
  canSchedule: boolean;
  onSwitchAccountAndContinue: (() => Promise<void>) | null;
  onChooseAccount: (() => void) | null;
}) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);

  const scheduled =
    recovery?.runId === runId && recovery.resetAt === resetAt && recovery.autoResume;
  // The server leaves snoozedUntil in place after the timer wakes the thread,
  // so a snooze whose reset has passed is no longer active.
  const resetPassed = useDeadlinePassed(resetAt === null ? null : Date.parse(resetAt));
  const snoozed =
    limitRecoveryOwnsSnooze({ runId, resetAt, recovery, snoozedUntil }) && !resetPassed;
  async function toggle(action: "resume" | "snooze") {
    if (resetAt === null) return;
    if (action === "snooze" && !snoozed && Date.parse(resetAt) <= Date.now()) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not snooze thread")),
        description: m(msg("The reset time has passed. Retry the thread manually.")),
      });
      // The deadline timer can lag after a throttled tab or sleep; disable now.
      deadlineStore(Date.parse(resetAt)).refresh();
      return;
    }
    setPending(true);
    try {
      await onChange({
        runId,
        resetAt,
        ...(action === "resume" ? { autoResume: !scheduled } : { snooze: !snoozed }),
      });
    } catch (cause) {
      toastManager.add({
        type: "error",
        title:
          action === "resume"
            ? m(msg("Could not change auto-resume"))
            : m(msg("Could not snooze thread")),
        description: errorToastDescription(cause),
      });
    }
    setPending(false);
  }
  async function switchAccount() {
    if (!onSwitchAccountAndContinue || switchingAccount) return;
    setSwitchingAccount(true);
    try {
      await onSwitchAccountAndContinue();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not switch account")),
        description: errorToastDescription(cause),
      });
    }
    setSwitchingAccount(false);
  }
  // Inline errors would widen the actions column and crush the title.
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
      {onSwitchAccountAndContinue ? (
        <InlineButton
          touchTarget="padded"
          disabled={switchingAccount || pending}
          onClick={() => void switchAccount()}
        >
          {switchingAccount ? gt("Switching...") : gt("Switch account & continue")}
        </InlineButton>
      ) : null}
      {onChooseAccount ? (
        <InlineButton touchTarget="padded" disabled={switchingAccount} onClick={onChooseAccount}>
          {gt("Choose account")}
        </InlineButton>
      ) : null}
      {canSchedule ? (
        <>
          <InlineButton
            touchTarget="padded"
            disabled={pending || switchingAccount}
            onClick={() => void toggle("resume")}
          >
            {pending
              ? gt("Saving...")
              : scheduled
                ? gt("Cancel auto-resume")
                : gt("Resume at reset")}
          </InlineButton>
          <InlineButton
            touchTarget="padded"
            disabled={pending || switchingAccount || (!snoozed && resetPassed)}
            onClick={() => void toggle("snooze")}
          >
            {pending ? gt("Saving...") : snoozed ? gt("Wake now") : gt("Snooze until reset")}
          </InlineButton>
        </>
      ) : null}
    </span>
  );
}
