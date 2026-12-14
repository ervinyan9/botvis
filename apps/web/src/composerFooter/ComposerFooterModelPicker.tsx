import type { ComponentProps } from "react";
import { T, useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";

import { resolveModelPickerAccountDisplay } from "../components/chat/modelPickerGroups";
import { ProviderInstanceIcon, providerTextColor } from "../components/chat/ProviderInstanceIcon";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { useEnvironmentAutoSwitchAccounts } from "../hooks/useSettings";
import { productSurface } from "../product/productFlags";
import { cn } from "../lib/utils";
import { composerModelPickerParts } from "./composerFooterSurface";
import {
  COMPOSER_MODEL_PICKER_ACCOUNT_BADGE_CLASS,
  COMPOSER_MODEL_PICKER_AUTO_ACCOUNT_BADGE_CLASS,
  COMPOSER_MODEL_PICKER_TRIGGER_CLASS,
  COMPOSER_MODEL_PICKER_WITH_ACCOUNT_TRIGGER_CLASS,
  COMPOSER_MODEL_PICKER_WITH_AUTO_ACCOUNT_TRIGGER_CLASS,
} from "./composerLookStyles";

/**
 * Upstream's model picker for the composer. With the UpComputer footer its
 * trigger shows the provider icon, provider name, model name, and optional
 * account label in a clean inline layout; a multi-model selection keeps
 * upstream's label.
 */
export function ComposerFooterModelPicker(props: ComponentProps<typeof ProviderModelPicker>) {
  const gt = useGT();
  const environmentAutoSwitch = useEnvironmentAutoSwitchAccounts(props.environmentId);
  if (productSurface("composerFooter") !== "upcomputer") return <ProviderModelPicker {...props} />;
  const parts = props.selectedModels === undefined ? composerModelPickerParts(props, gt) : null;
  const activeEntry =
    parts !== null
      ? (props.instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId) ?? null)
      : null;
  const accountDisplay =
    activeEntry !== null
      ? resolveModelPickerAccountDisplay({
          activeEntry,
          entries: props.instanceEntries,
          accountSelectionMode: props.accountSelectionMode,
          environmentAutoSwitch,
          hasEnvironment: props.environmentId !== null,
        })
      : null;
  const isAutoAccount = accountDisplay?.mode === "auto";
  const currentAccountLabel = parts?.accountLabel ?? accountDisplay?.accountLabel ?? null;
  const hasAccountBadge = parts !== null && (isAutoAccount || currentAccountLabel !== null);
  const fullText =
    parts === null
      ? undefined
      : isAutoAccount
        ? [parts.providerLabel, parts.modelLabel, gt("Auto-switch account"), currentAccountLabel]
            .filter(Boolean)
            .join(" · ")
        : parts.fullText;
  const triggerContent =
    parts !== null ? (
      <>
        {activeEntry ? (
          <span
            data-chat-provider-model-picker-icon="true"
            className="inline-flex shrink-0 items-center"
            aria-hidden="true"
          >
            <ProviderInstanceIcon
              driverKind={activeEntry.driverKind}
              displayName={activeEntry.displayName}
              accentColor={activeEntry.accentColor}
              acpRegistryAgentId={activeEntry.acpRegistryAgentId}
              acpRegistryIconUrl={activeEntry.acpRegistryIconUrl}
              className="size-4"
              iconClassName={cn(
                "size-4",
                providerTextColor(activeEntry.driverKind),
                props.activeProviderIconClassName,
              )}
              indicatorBackground={props.instanceIndicatorBackground ?? "var(--contrast-input)"}
            />
          </span>
        ) : null}
        <span
          className={cn(
            "min-w-0 font-medium text-foreground",
            parts.modelLabel !== null
              ? "max-w-28 shrink-[4] truncate sm:max-w-36"
              : "shrink-0 truncate",
          )}
        >
          {parts.providerLabel}
        </span>
        {parts.modelLabel !== null ? (
          <span className="min-w-0 shrink truncate text-(--composer-muted)">
            {parts.modelLabel}
          </span>
        ) : null}
        {isAutoAccount ? (
          <span
            data-composer-account-badge="true"
            data-account-selection-mode="auto"
            className={COMPOSER_MODEL_PICKER_AUTO_ACCOUNT_BADGE_CLASS}
          >
            <span className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground/85">
              <RefreshCwIcon
                aria-hidden="true"
                className="size-2.5 shrink-0 text-muted-foreground"
              />
              <span>
                <T context="short badge indicating automatic account failover is on">Auto</T>
              </span>
            </span>
            {currentAccountLabel !== null ? (
              <>
                <span aria-hidden="true" className="shrink-0 text-muted-foreground/60">
                  ·
                </span>
                <span className="min-w-0 truncate text-muted-foreground">
                  {currentAccountLabel}
                </span>
              </>
            ) : null}
          </span>
        ) : currentAccountLabel !== null ? (
          <span
            data-composer-account-badge="true"
            data-account-selection-mode="manual"
            className={COMPOSER_MODEL_PICKER_ACCOUNT_BADGE_CLASS}
          >
            {currentAccountLabel}
          </span>
        ) : null}
      </>
    ) : undefined;
  return (
    <ProviderModelPicker
      {...props}
      {...(fullText === undefined ? {} : { triggerLabel: fullText })}
      {...(triggerContent === undefined ? {} : { triggerContent })}
      triggerClassName={cn(
        isAutoAccount
          ? COMPOSER_MODEL_PICKER_WITH_AUTO_ACCOUNT_TRIGGER_CLASS
          : hasAccountBadge
            ? COMPOSER_MODEL_PICKER_WITH_ACCOUNT_TRIGGER_CLASS
            : COMPOSER_MODEL_PICKER_TRIGGER_CLASS,
        props.triggerClassName,
        "ms-0",
      )}
    />
  );
}
