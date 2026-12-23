import { SettingsPagePending } from "../components/settings/SettingsPagePending";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { Outlet, createFileRoute, redirect, useLocation } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { T, useGT, useMessages, Var } from "gt-react";
import { Empty, EmptyDescription, EmptyMedia } from "../components/ui/empty";
import { RotateCcwIcon, UnplugIcon } from "lucide-react";
import { Button } from "../components/ui/button";
import { useSettingsRestore } from "../components/settings/useSettingsRestore";

import { AppRouteModal, AppRouteModalClose } from "../components/AppRouteModal";
import {
  isProjectsSettingsTabPath,
  ProjectsSettingsTabs,
} from "../components/settings/ProjectsSettingsTabs";
import { SettingsBreadcrumb } from "../components/settings/SettingsBreadcrumb";
import { SettingsSidebarNav } from "../components/settings/SettingsSidebarNav";
import { useShownPathname } from "../hooks/useShownPathname";
import {
  SettingsScopeProvider,
  useSettingsScope,
} from "../components/settings/SettingsScopeContext";
import { hasBotvisFeature } from "../product/ProductSlots";
import { useResolvedActiveHostEnvironmentId } from "../state/activeHost";
import { useEnvironments } from "../state/environments";
import { SettingsScopeNotice } from "../components/settings/SettingsScopeNotice";
import { SETTINGS_DEVICE_ONLY_PATHS } from "../components/settings/SettingsScopeSentence";
import { SettingsPageContainer } from "../components/settings/settingsLayout";
import {
  retainSettingsScope,
  validateSettingsRouteSearch,
} from "../components/settings/settingsScopeNavigation";
import {
  isSingleEnvironmentSettingsPath,
  resolveInitialSettingsScopeSearch,
} from "../components/settings/settingsTargetMachine.logic";
import {
  getSettingsSearchTargetScope,
  getThreadAutoSettlementSearchAvailability,
  isSettingsSearchScopeAvailable,
  movedSettingsPath,
} from "../components/settings/settingsSearch";

function RestoreDeviceDefaultsButton({ onRestored }: { onRestored: () => void }) {
  const { changedSettingLabels, restoreDefaults } = useSettingsRestore(onRestored);
  return (
    <Button
      size="xs"
      variant="ghost"
      disabled={changedSettingLabels.length === 0}
      onClick={() => void restoreDefaults()}
    >
      <RotateCcwIcon className="mx-1 size-3.5" />
      <span className="max-sm:sr-only">
        <T>Restore device defaults</T>
      </span>
    </Button>
  );
}

function SettingsScopeBoundary({ pathname, children }: { pathname: string; children: ReactNode }) {
  const { scope, connectedEnvironments } = useSettingsScope();
  const { environments } = useEnvironments();
  const gt = useGT();
  const m = useMessages();
  const hash = useLocation({ select: (location) => location.hash });
  const searchTarget = getSettingsSearchTargetScope(hash);
  const autoSettlementAvailability = searchTarget?.requiresThreadAutoSettlement
    ? getThreadAutoSettlementSearchAvailability(environments, scope)
    : null;
  if (
    scope.kind !== "unavailable" &&
    searchTarget &&
    autoSettlementAvailability &&
    !autoSettlementAvailability.isTargetAvailable
  ) {
    return (
      <SettingsScopeNotice
        target="environment"
        targetId={hash}
        eligibleEnvironmentIds={autoSettlementAvailability.eligibleEnvironmentIds}
      >
        {autoSettlementAvailability.eligibleEnvironmentIds.length > 0
          ? gt("{title} requires a supporting environment. Choose one to continue.", {
              title: m(searchTarget.title),
            })
          : gt(
              "{title} requires a supporting environment. Connect or update an environment to continue.",
              { title: m(searchTarget.title) },
            )}
      </SettingsScopeNotice>
    );
  }
  if (
    scope.kind !== "unavailable" &&
    searchTarget &&
    !isSettingsSearchScopeAvailable(searchTarget.scope, scope.kind)
  ) {
    const target =
      searchTarget.scope === "environment" ||
      searchTarget.scope === "project" ||
      searchTarget.scope === "checkout"
        ? searchTarget.scope
        : "all";
    return (
      <SettingsScopeNotice target={target} targetId={hash}>
        {gt(
          "{title} is not available for the selected target. Choose its owning scope to continue.",
          { title: m(searchTarget.title) },
        )}
      </SettingsScopeNotice>
    );
  }
  if (SETTINGS_DEVICE_ONLY_PATHS.has(pathname) || pathname === "/settings/projects") {
    return children;
  }
  if (
    scope.kind === "unavailable" ||
    (scope.kind === "environment" && connectedEnvironments.length === 0)
  ) {
    return (
      <SettingsPageContainer>
        <Empty size="compact">
          <EmptyMedia variant="icon">
            <UnplugIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyDescription>
            {scope.kind === "unavailable" ? (
              scope.message
            ) : (
              <T>
                Reconnect <Var>{scope.label}</Var> to change its settings.
              </T>
            )}
          </EmptyDescription>
        </Empty>
      </SettingsPageContainer>
    );
  }
  return children;
}

const CLIENT_PREFERENCE_ONLY_PATHS: ReadonlySet<string> = new Set([
  "/settings/general",
  "/settings/appearance",
  "/settings/chat",
  "/settings/diffs",
  "/settings/snap-shot",
]);

function SettingsContentLayout() {
  const gt = useGT();
  const contentArea = workspaceAreaProps("settings", 1, gt("Settings content"));
  const location = useLocation();
  const shownPathname = useShownPathname();
  const { search, environment, targetEnvironment, isRemoteTarget } = useSettingsScope();
  const isUsagePage = location.pathname === "/settings/usage";
  const contentScopeKey =
    location.pathname === "/settings/diagnostics" ||
    location.pathname === "/settings/logs" ||
    location.pathname === "/settings/providers"
      ? environment?.environmentId
      : JSON.stringify(search);
  const [restoreSignal, setRestoreSignal] = useState(0);
  const showClientPreferenceNotice =
    isRemoteTarget &&
    targetEnvironment !== null &&
    CLIENT_PREFERENCE_ONLY_PATHS.has(location.pathname);

  return (
    <AppRouteModal label={gt("Settings")}>
      <div className="relative flex min-h-0 flex-1">
        <SettingsSidebarNav pathname={location.pathname} />
        <div {...contentArea} className="flex min-h-0 min-w-0 flex-1 flex-col">
          {isUsagePage ? null : (
            <header className="flex h-13 shrink-0 items-center gap-3 border-b border-border/80 ps-5 pe-3">
              <SettingsBreadcrumb pathname={location.pathname} />
              <div className="ms-auto flex shrink-0 items-center gap-1">
                {location.pathname === "/settings/general" ? (
                  <RestoreDeviceDefaultsButton
                    onRestored={() => setRestoreSignal((value) => value + 1)}
                  />
                ) : null}
                <AppRouteModalClose />
              </div>
            </header>
          )}
          {showClientPreferenceNotice ? (
            <div className="shrink-0 border-b border-border/60 bg-muted/35 px-5 py-2 text-xs text-muted-foreground">
              <T>
                This page controls local client preferences on this device. Providers, agents,
                schedules, and other host settings apply to{" "}
                <span className="font-medium text-foreground">
                  <Var>{targetEnvironment.label}</Var>
                </span>
                .
              </T>
            </div>
          ) : null}
          {isProjectsSettingsTabPath(location.pathname) ? (
            <ProjectsSettingsTabs pathname={location.pathname} />
          ) : null}
          <div key={`${contentScopeKey}:${restoreSignal}`} className="min-h-0 flex flex-1 flex-col">
            {/* UpComputer: until a page's lazy chunk has loaded on its first visit, the
                outlet still holds the previous page, which must not sit under this header. */}
            {shownPathname === location.pathname ? (
              <SettingsScopeBoundary pathname={location.pathname}>
                <Outlet />
              </SettingsScopeBoundary>
            ) : (
              <>
                {isUsagePage ? (
                  <div className="flex justify-end p-2">
                    <AppRouteModalClose />
                  </div>
                ) : null}
                <SettingsPagePending />
              </>
            )}
          </div>
        </div>
      </div>
    </AppRouteModal>
  );
}

function SettingsRouteLayout() {
  const rawSearch = Route.useSearch();
  const navigate = Route.useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const activeHostEnvironmentId = useResolvedActiveHostEnvironmentId();
  const { environments: availableEnvironments } = useEnvironments();
  const [explicitAllMachine, setExplicitAllMachine] = useState(false);
  const effectiveSearch = resolveInitialSettingsScopeSearch({
    rawSearch,
    activeHostEnvironmentId,
    availableEnvironments,
    explicitAllMachine,
  });
  return (
    <SettingsScopeProvider
      search={effectiveSearch}
      singleEnvironment={isSingleEnvironmentSettingsPath(pathname, { hasBotvisFeature })}
      deviceOnly={SETTINGS_DEVICE_ONLY_PATHS.has(pathname)}
      onChange={(next) => {
        const nextIsExplicitAll =
          next.machine === undefined && next.project === undefined && next.checkout === undefined;
        setExplicitAllMachine(nextIsExplicitAll);
        // Send every axis so retain middleware recognizes "all" as an explicit target.
        void navigate({
          to: pathname,
          search: () => ({
            project: next.project,
            machine: next.machine,
            checkout: next.checkout,
          }),
          hash: "",
          resetScroll: false,
        });
      }}
    >
      <SettingsContentLayout />
    </SettingsScopeProvider>
  );
}

export const Route = createFileRoute("/_chat/settings")({
  validateSearch: validateSettingsRouteSearch,
  search: { middlewares: [retainSettingsScope] },
  beforeLoad: async ({ location }) => {
    if (location.pathname === "/settings") {
      throw redirect({ to: "/settings/general", replace: true });
    }
    const moved = movedSettingsPath(location.pathname, location.hash);
    if (moved) throw redirect({ to: moved, search: true, hash: true, replace: true });
  },
  component: SettingsRouteLayout,
});
