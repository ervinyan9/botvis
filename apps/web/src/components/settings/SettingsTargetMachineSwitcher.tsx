import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  LayersIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import {
  ConnectionStatusDot,
  connectionPhaseDotClassName,
  connectionPhasePingClassName,
} from "../ConnectionStatusDot";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { buildSettingsTargetMachineItems } from "./settingsTargetMachine.logic";

function phaseStatusLabel(phase: EnvironmentConnectionPhase, gt: ReturnType<typeof useGT>): string {
  switch (phase) {
    case "connected":
      return gt("Online");
    case "connecting":
      return gt("Connecting");
    case "error":
      return gt("Connection error");
    case "unsupported":
      return gt("Update required");
    default:
      return gt("Offline");
  }
}

/**
 * Target machine switcher pinned at the top of the Settings sidebar.
 * Defaults to the active host machine when Settings opens and lets the user
 * switch between remote machines, this local computer, or all machines.
 */
export function SettingsTargetMachineSwitcher({
  compactSearchOpen,
}: {
  readonly compactSearchOpen: boolean;
}) {
  const gt = useGT();
  const settingsScope = useOptionalSettingsScope();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [open, setOpen] = useState(false);

  if (settingsScope === null) return null;

  const selectedEnvironmentId = settingsScope.targetEnvironment?.environmentId ?? null;
  const items = buildSettingsTargetMachineItems({
    environments,
    selectedEnvironmentId,
    localEnvironmentId: settingsScope.localEnvironmentId,
    primaryEnvironmentId,
  });

  const activeItem = items.find((item) => item.active) ?? null;
  const isAllMode = activeItem === null && settingsScope.scope.kind === "all";
  const targetLabel =
    activeItem?.label ??
    (items.length === 0
      ? gt("No environments")
      : isAllMode
        ? gt("All environments")
        : gt("Select machine"));
  const selectLabel = gt("Select environment");
  const onlineCount = items.filter((item) => item.phase === "connected").length;
  const isRemote = activeItem !== null && !activeItem.isLocal;

  const activeDotClass = activeItem
    ? connectionPhaseDotClassName(activeItem.phase)
    : "bg-muted-foreground/40";
  const activePingClass = activeItem ? connectionPhasePingClassName(activeItem.phase) : null;

  const handleSelectMachine = (environmentId: string | null) => {
    setOpen(false);
    if (environmentId === null) {
      settingsScope.selectScope({});
    } else {
      settingsScope.selectScope({ machine: environmentId });
    }
  };

  return (
    <div data-settings-machine-switcher="" className="shrink-0">
      <Popover open={open} onOpenChange={setOpen}>
        {/* Full-width switcher */}
        <div className={cn(!compactSearchOpen && "max-md:hidden")}>
          <PopoverTrigger
            render={
              <button
                type="button"
                data-testid="settings-target-machine-trigger"
                aria-label={`${selectLabel}: ${targetLabel}`}
                className={cn(
                  "flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  isRemote
                    ? "border-primary/35 bg-primary/6 text-sidebar-foreground hover:bg-primary/10"
                    : "border-sidebar-border/80 bg-sidebar-row-hover/35 text-sidebar-foreground hover:bg-sidebar-row-hover",
                )}
              />
            }
          >
            <span className="relative flex size-4 shrink-0 items-center justify-center text-sidebar-muted-foreground">
              {activeItem ? (
                <EnvironmentMachineIcon
                  aria-hidden
                  kind={activeItem.machineKind}
                  className="size-3.5"
                />
              ) : (
                <LayersIcon aria-hidden className="size-3.5" />
              )}
            </span>
            {activeItem ? (
              <ConnectionStatusDot dotClassName={activeDotClass} pingClassName={activePingClass} />
            ) : null}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-2xs text-sidebar-muted-foreground">{selectLabel}</span>
              <span className="truncate font-semibold">{targetLabel}</span>
            </span>
            {activeItem ? (
              <span
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 text-3xs font-medium",
                  activeItem.isLocal
                    ? "bg-muted text-muted-foreground"
                    : "bg-primary/15 text-primary",
                )}
              >
                {activeItem.isLocal ? gt("Local") : gt("Remote")}
              </span>
            ) : null}
            <ChevronsUpDownIcon
              aria-hidden
              className="size-3 shrink-0 text-sidebar-muted-foreground/75"
            />
          </PopoverTrigger>
        </div>

        {/* Compact icon-rail switcher */}
        {compactSearchOpen ? null : (
          <div className="hidden justify-center max-md:flex">
            <Tooltip>
              <TooltipTrigger
                render={
                  <PopoverTrigger
                    render={
                      <button
                        type="button"
                        aria-label={`${selectLabel}: ${targetLabel}`}
                        className={cn(
                          "relative flex size-9 cursor-pointer items-center justify-center rounded-md border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          isRemote
                            ? "border-primary/35 bg-primary/8 text-primary hover:bg-primary/12"
                            : "border-transparent text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                        )}
                      />
                    }
                  >
                    {activeItem ? (
                      <EnvironmentMachineIcon
                        aria-hidden
                        kind={activeItem.machineKind}
                        className="size-4"
                      />
                    ) : (
                      <LayersIcon aria-hidden className="size-4" />
                    )}
                    {activeItem ? (
                      <span
                        className={cn(
                          "absolute right-1.5 bottom-1.5 size-1.75 rounded-full ring-2 ring-sidebar",
                          activeDotClass,
                        )}
                      />
                    ) : null}
                  </PopoverTrigger>
                }
              />
              <TooltipPopup side="right">{`${selectLabel}: ${targetLabel}`}</TooltipPopup>
            </Tooltip>
          </div>
        )}

        <PopoverPopup side="bottom" align="start" padding="compact" width="sm" className="w-64">
          <div className="flex items-center justify-between px-1 pb-1.5">
            <span className="text-2xs font-semibold tracking-wide text-muted-foreground">
              {selectLabel}
            </span>
            <span className="text-2xs text-muted-foreground tabular-nums">
              {gt("{online}/{total} online", { online: onlineCount, total: items.length })}
            </span>
          </div>

          <div className="space-y-0.5">
            {items.map((item) => (
              <button
                key={item.environmentId}
                type="button"
                data-settings-target-machine={item.environmentId}
                aria-pressed={item.active}
                onClick={() => handleSelectMachine(item.environmentId)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  item.active
                    ? "bg-accent/70 text-foreground"
                    : "text-foreground/90 hover:bg-muted/60",
                )}
              >
                <EnvironmentMachineIcon
                  aria-hidden
                  kind={item.machineKind}
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{item.label}</span>
                    <span
                      className={cn(
                        "shrink-0 rounded px-1 py-0.5 text-3xs font-medium",
                        item.isLocal
                          ? "bg-muted text-muted-foreground"
                          : "bg-primary/15 text-primary",
                      )}
                    >
                      {item.isLocal ? gt("Local") : gt("Remote")}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-2xs text-muted-foreground">
                    <ConnectionStatusDot
                      dotClassName={connectionPhaseDotClassName(item.phase)}
                      pingClassName={connectionPhasePingClassName(item.phase)}
                    />
                    <span className="truncate">
                      {item.secondary
                        ? `${phaseStatusLabel(item.phase, gt)} · ${item.secondary}`
                        : phaseStatusLabel(item.phase, gt)}
                    </span>
                  </div>
                </div>
                {item.active ? <CheckIcon className="size-3.5 shrink-0 text-primary" /> : null}
              </button>
            ))}

            {items.length > 0 && !settingsScope.singleEnvironment ? (
              <div className="mt-1 border-t border-border/60 pt-1">
                <button
                  type="button"
                  data-settings-target-machine="all"
                  aria-pressed={isAllMode}
                  onClick={() => handleSelectMachine(null)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    isAllMode
                      ? "bg-accent/70 text-foreground"
                      : "text-foreground/90 hover:bg-muted/60",
                  )}
                >
                  <LayersIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {gt("All environments")}
                  </span>
                  {isAllMode ? <CheckIcon className="size-3.5 shrink-0 text-primary" /> : null}
                </button>
              </div>
            ) : null}
          </div>

          <div className="mt-1 border-t border-border/60 pt-1">
            <Link
              to="/settings/connections"
              hash="remote-environments"
              hashScrollIntoView={false}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-md px-2 py-2 text-xs font-medium hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <Settings2Icon aria-hidden className="size-3.5 text-muted-foreground" />
              <T>Open Environments</T>
              <ChevronRightIcon aria-hidden className="ms-auto size-3.5 text-muted-foreground" />
            </Link>
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
