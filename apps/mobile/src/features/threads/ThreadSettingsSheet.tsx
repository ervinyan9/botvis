import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@t3tools/client-runtime/model-traits";
import { useGT, useLocale, useMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
} from "@t3tools/contracts";
import {
  modelPreferencesMigrationPatch,
  resolveModelPreferences,
} from "@t3tools/shared/serverSettings";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  RuntimeMode,
  ServerSettings,
  ThreadId,
} from "@t3tools/contracts";
import type { LegendListRenderItemProps } from "@legendapp/list/react-native";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { type NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Haptics from "expo-haptics";
import { AsyncResult } from "effect/reactivity";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { ROW_MIN_HEIGHT } from "../../components/ui/listMetrics";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useReducedMotion,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { useReduceMotionEnabled } from "../../lib/appState";
import {
  buildModelOptions,
  groupByProvider,
  serverConfigForCwd,
  type ModelOption,
  type ProviderGroup,
  withStoredThreadModelOptions,
} from "../../lib/modelOptions";
import { groupModelsBySubProvider } from "@t3tools/client-runtime/providerSubProviders";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { ChatGptSharingStatus } from "./ChatGptSharingStatus";
import { AccountQuotaBadges } from "../usage/AccountQuotaBadges";
import { hasVisibleAccountQuota } from "../usage/accountQuotaSummary";
import { environmentCatalog } from "../../connection/catalog";
import { useEnvironmentQuery } from "../../state/query";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadReportedModelSelection } from "../../state/entities";
import {
  setComposerDraftText,
  updateComposerDraftSettings,
  useComposerDraft,
  useComposerDraftSettings,
} from "../../state/use-composer-drafts";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { activeComposerDraftKey, useQueuedRunEdit } from "../../state/queued-run-edit";
import { selectThreadModel } from "../../state/thread-model-selection";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { providerWorkspaceSnapshotRefresh } from "../../state/provider-workspace-snapshot-refresh";
import { threadAllowsProviderSwitch } from "../../state/thread-provider-switching";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useNewTaskFlow } from "./new-task-flow-provider";
import {
  createProviderCatalogRefreshRunner,
  providerCatalogRefreshError,
} from "./provider-catalog-refresh";
import { ModelRow, ChoiceRow } from "./ThreadSettingsRows";
import {
  compatibleRuntimeModeForChoices,
  runtimeModeChoicesForSupportedModes,
  withManagedRuntimeModeLimits,
  type RuntimeModeChoice,
  selectableChoices,
} from "./thread-settings-options";
import {
  FAVORITES_AGENT_KEY,
  agentSupportsAutoSwitch,
  favoritesFirst,
  filterAgentAccounts,
  groupProviderGroupsByAgent,
  modelFavoriteKey,
  modelMatchesCatalogQuery,
  providerSectionIsCollapsed,
  resolveActiveAccountForAgent,
  resolveActiveAgentKey,
  resolveAutoSwitchAccountForAgent,
  resolveImmediateModelSelection,
  resolveTargetModelForAccountSwitch,
  splitFooterOptionDescriptors,
  type AgentAccountEntry,
  type AgentGroup,
} from "./thread-settings-sheet-state";
import { formatProviderUpdateRequiredNotice } from "@t3tools/client-runtime/providerUpdateRequiredModels";
import type { MessageResolver } from "../../i18n/messages";

const THREAD_SETTINGS_MAINTAIN_VISIBLE_CONTENT_POSITION = {
  data: false,
  size: true,
} as const;
const THREAD_SETTINGS_CATALOG_LAYOUT_TRANSITION = LinearTransition.duration(160);
const THREAD_SETTINGS_CATALOG_ENTER_TRANSITION = FadeIn.duration(120);
const THREAD_SETTINGS_CATALOG_EXIT_TRANSITION = FadeOut.duration(100);
const ACCOUNT_FILTER_THRESHOLD = 6;
const EMPTY_MODEL_FAVORITES: ReadonlyArray<{
  readonly provider: ProviderInstanceId;
  readonly model: string;
}> = [];
// Servers that predate `migrateModelPreferences` drop it and keep reporting null favorites.
const attemptedMigrationGenerations = new Map<EnvironmentId, number>();

const POPOVER_ELEVATION_STYLE = Platform.select({
  ios: {
    shadowColor: "#000000",
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  android: { elevation: 8 },
  default: {},
});

type FooterPopoverState =
  | { readonly kind: "runtime" }
  | { readonly kind: "descriptor"; readonly id: string }
  | null;

type ThreadSettingsSessionProps = {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly cwd: string | null;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly lockedProviderInstanceId?: ProviderInstanceId;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly selectedModel: ModelSelection | null;
  readonly prompt: string;
  readonly onPromptChange: (prompt: string) => void;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly onSelectModel: (option: ModelOption) => void;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
  readonly optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly onUpdateOptionSelections: (selections: ReadonlyArray<ProviderOptionSelection>) => void;
  readonly runtimeMode: RuntimeMode;
  readonly onUpdateRuntimeMode: (mode: RuntimeMode) => void;
  readonly initialOpenAccountSwitcher?: boolean;
  readonly onClose: () => void;
};

/** The composer draft the sheet edits: the thread's own, or a queued message being edited. */
export type ExistingThreadSettingsRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string;
  readonly initialOpenAccountSwitcher?: boolean;
};

type ThreadSettingsSessionValue = {
  readonly environmentId: EnvironmentId | null;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly agentGroups: ReadonlyArray<AgentGroup>;
  readonly activeAgentKey: string | null;
  readonly activeAgent: AgentGroup | null;
  readonly activeAccount: AgentAccountEntry | null;
  readonly autoSwitchEnabled: boolean;
  readonly canWriteSettings: boolean;
  readonly canRefreshQuota: boolean;
  readonly activeAgentAutoSelected: boolean;
  readonly accountDropdownOpen: boolean;
  readonly setAccountDropdownOpen: (open: boolean) => void;
  readonly accountFilterQuery: string;
  readonly setAccountFilterQuery: (query: string) => void;
  readonly footerPopover: FooterPopoverState;
  readonly setFooterPopover: (next: FooterPopoverState) => void;
  readonly selectAgent: (agentKey: string) => void;
  readonly selectAccount: (agentKey: string, providerKey: string) => void;
  readonly selectAutoAccount: (agentKey: string) => void;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesLoaded: boolean;
  readonly toggleFavorite: (option: ModelOption) => void;
  readonly toggleHidden: (option: ModelOption) => void;
  readonly pendingHiddenKeys: ReadonlySet<string>;
  readonly manageHidden: boolean;
  readonly setManageHidden: (value: boolean) => void;
  readonly runtimeMode: RuntimeMode;
  readonly runtimeModeChoices: ReadonlyArray<RuntimeModeChoice>;
  readonly onUpdateRuntimeMode: (mode: RuntimeMode) => void;
  readonly displayedDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly promptTraits: ReturnType<typeof getPromptControlledTraits>;
  readonly displayedModelSelection: ModelSelection | null;
  readonly reportedModelSelection: ModelSelection | null;
  readonly providerExpansionOverrides: ReadonlySet<string>;
  readonly searchQuery: string;
  readonly showLegacy: boolean;
  readonly applyOptionChange: (id: string, value: string | boolean) => void;
  readonly isApplied: (option: ModelOption) => boolean;
  readonly selectModel: (option: ModelOption) => void;
  readonly setSearchQuery: (query: string) => void;
  readonly setShowLegacy: (showLegacy: boolean) => void;
  readonly toggleProvider: (providerKey: string) => void;
  readonly onClose: () => void;
  /** The provider whose catalog for this folder the picker keeps fresh. */
  readonly workspaceScan: { readonly instanceId: ProviderInstanceId; readonly cwd: string } | null;
};

const ThreadSettingsSessionContext = createContext<ThreadSettingsSessionValue | null>(null);

function ThreadSettingsSessionProvider(
  props: ThreadSettingsSessionProps & { readonly children: ReactNode },
) {
  const gt = useGT();
  const messages = useMessages();
  const registry = use(RegistryContext);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const config = props.environmentId ? configs.get(props.environmentId) : undefined;
  const settings = config?.settings;
  const autoSwitchEnabled = (settings ?? DEFAULT_SERVER_SETTINGS).autoSwitchProviderAccounts;
  const canWriteSettings = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const canRefreshQuota =
    useEnvironmentScope(props.environmentId, AuthOrchestrationReadScope) &&
    props.environmentId !== null;
  const connection = useEnvironmentQuery(
    props.environmentId ? environmentCatalog.stateAtom(props.environmentId) : null,
  ).data;
  const connectionGeneration = connection?.phase === "connected" ? connection.generation : null;
  const [manageHidden, setManageHidden] = useState(false);
  const pendingHidden = useRef(new Set<string>());
  const pendingFavorites = useRef(
    new Map<string, { favorite: boolean; settings: ServerSettings; pending: boolean }>(),
  );
  const [pendingHiddenKeys, setPendingHiddenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const providerGroups =
    manageHidden && config
      ? groupByProvider(
          buildModelOptions(
            serverConfigForCwd(config, props.cwd),
            props.selectedModel,
            props.lockedProviderInstanceId,
            props.projectId,
            true,
          ),
        )
      : props.providerGroups;
  const legacyFavorites = AsyncResult.isSuccess(preferences)
    ? (preferences.value.modelFavorites ?? EMPTY_MODEL_FAVORITES)
    : EMPTY_MODEL_FAVORITES;
  const favoritesLoaded =
    settings !== undefined && (settings.favorites !== null || AsyncResult.isSuccess(preferences));
  const modelFavorites = resolveModelPreferences(settings ?? DEFAULT_SERVER_SETTINGS, {
    favorites: legacyFavorites,
  }).favorites;
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, "model favorites update");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the one-time legacy model favorites migration to server settings once per connection
  useEffect(() => {
    if (
      !props.environmentId ||
      !settings ||
      !AsyncResult.isSuccess(preferences) ||
      connectionGeneration === null ||
      attemptedMigrationGenerations.get(props.environmentId) === connectionGeneration
    )
      return;
    const patch = modelPreferencesMigrationPatch(settings, { favorites: legacyFavorites });
    if (!patch) return;
    attemptedMigrationGenerations.set(props.environmentId, connectionGeneration);
    void saveSettings({ environmentId: props.environmentId, input: { patch } });
  }, [
    connectionGeneration,
    legacyFavorites,
    preferences,
    props.environmentId,
    saveSettings,
    settings,
  ]);
  const favoriteKeys = new Set(
    modelFavorites.map((favorite) => modelFavoriteKey(favorite.provider, favorite.model)),
  );
  const toggleFavorite = async (option: ModelOption) => {
    const environmentId = props.environmentId;
    if (!favoritesLoaded || !environmentId) return;
    const currentSettings = registry.get(environmentServerConfigsAtom).get(environmentId)?.settings;
    if (!currentSettings) return;
    const favorites = resolveModelPreferences(currentSettings, {
      favorites: legacyFavorites,
    }).favorites;
    const key = JSON.stringify([
      environmentId,
      option.selection.instanceId,
      option.selection.model,
    ]);
    const previous = pendingFavorites.current.get(key);
    const previousFavorite =
      previous && (previous.pending || previous.settings.favorites === currentSettings.favorites)
        ? previous.favorite
        : favorites.some(
            (favorite) =>
              favorite.provider === option.selection.instanceId &&
              favorite.model === option.selection.model,
          );
    const pending = { favorite: !previousFavorite, settings: currentSettings, pending: true };
    pendingFavorites.current.set(key, pending);
    void Haptics.selectionAsync();
    const result = await saveSettings({
      environmentId: environmentId,
      input: {
        patch: {
          setModelFavorites: [
            {
              provider: option.selection.instanceId,
              model: option.selection.model,
              favorite: pending.favorite,
            },
          ],
          ...(currentSettings.favorites === null ? { migrateModelPreferences: { favorites } } : {}),
        },
      },
    });
    if (
      AsyncResult.isSuccess(result) &&
      registry.get(environmentServerConfigsAtom).get(environmentId)?.settings.favorites ===
        currentSettings.favorites
    ) {
      pending.pending = false;
    }
    if (pending.pending && pendingFavorites.current.get(key) === pending) {
      if (
        previous &&
        !previous.pending &&
        registry.get(environmentServerConfigsAtom).get(environmentId)?.settings.favorites ===
          previous.settings.favorites
      ) {
        pendingFavorites.current.set(key, previous);
      } else {
        pendingFavorites.current.delete(key);
      }
    }
  };
  const toggleHidden = (option: ModelOption) => {
    if (
      !settings ||
      !props.environmentId ||
      !option.canHide ||
      pendingHidden.current.has(option.key)
    )
      return;
    pendingHidden.current.add(option.key);
    setPendingHiddenKeys(new Set(pendingHidden.current));
    void Haptics.selectionAsync();
    void saveSettings({
      environmentId: props.environmentId,
      input: {
        patch: {
          setModelsHidden: [
            {
              provider: option.selection.instanceId,
              model: option.selection.model,
              hidden: !option.isHidden,
            },
          ],
        },
      },
    }).then(() => {
      pendingHidden.current.delete(option.key);
      setPendingHiddenKeys(new Set(pendingHidden.current));
    });
  };
  const now = useNowMinuteMs();
  const [showLegacyToggle, setShowLegacyToggle] = useState(false);
  const [selectedAgentKey, setSelectedAgentKey] = useState<string | null>(null);
  const [selectedAccountByAgent, setSelectedAccountByAgent] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [accountDropdownOpen, setAccountDropdownOpenState] = useState(
    () => props.initialOpenAccountSwitcher === true,
  );
  const [accountFilterQuery, setAccountFilterQuery] = useState("");
  const [footerPopover, setFooterPopoverState] = useState<FooterPopoverState>(null);
  const [providerExpansionOverrides, setProviderExpansionOverrides] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const displayedModelSelection = props.selectedModel;

  const setAccountDropdownOpen = (open: boolean) => {
    setAccountDropdownOpenState(open);
    if (open) {
      setFooterPopoverState(null);
    } else {
      setAccountFilterQuery("");
    }
  };

  const setFooterPopover = (next: FooterPopoverState) => {
    setFooterPopoverState(next);
    if (next !== null) {
      setAccountDropdownOpenState(false);
      setAccountFilterQuery("");
    }
  };

  const agentGroups = groupProviderGroupsByAgent(
    providerGroups,
    config,
    now,
    displayedModelSelection,
  );
  const activeAgentKey = resolveActiveAgentKey({
    agentGroups,
    selectedAgentKey,
    displayedModelSelection,
    allowFavorites: true,
  });
  const activeAgent =
    activeAgentKey !== null && activeAgentKey !== FAVORITES_AGENT_KEY
      ? (agentGroups.find((agent) => agent.key === activeAgentKey) ?? null)
      : null;
  const activeAccount = activeAgent
    ? resolveActiveAccountForAgent({
        agent: activeAgent,
        preferredProviderKey: selectedAccountByAgent.get(activeAgent.key),
        displayedModelSelection,
      })
    : null;
  const activeAgentAutoSelected =
    props.environmentId !== null && agentSupportsAutoSwitch(activeAgent) && autoSwitchEnabled;

  const isApplied = (option: ModelOption) =>
    option.selection.instanceId === props.selectedModel?.instanceId &&
    option.selection.model === props.selectedModel.model;

  const displayedDescriptors = props.optionDescriptors;
  const promptTraits = getPromptControlledTraits(displayedDescriptors, props.prompt);
  const displayedModel =
    props.providerGroups.flatMap((group) => group.models).find((option) => isApplied(option)) ??
    null;
  const runtimeModeChoices = withManagedRuntimeModeLimits(
    runtimeModeChoicesForSupportedModes(displayedModel?.supportedRuntimeModes),
    [config?.managedPolicy],
    messages,
  );
  const compatibleRuntimeMode = compatibleRuntimeModeForChoices(
    props.runtimeMode,
    runtimeModeChoices,
  );

  const applyOptionChange = (id: string, value: string | boolean) => {
    const descriptor = displayedDescriptors.find((entry) => entry.id === id);
    const change =
      descriptor?.type === "select" && typeof value === "string"
        ? getTraitSelectChange(
            { ...promptTraits, descriptors: displayedDescriptors },
            descriptor,
            props.prompt,
            value,
          )
        : null;
    if (descriptor?.type === "select") {
      if (!change) return;
      if (change.prompt !== props.prompt) {
        props.onPromptChange(change.prompt);
      }
    }
    const next = change
      ? (change.modelOptions ?? [])
      : applyProviderOptionSelection(displayedDescriptors, { id, value });
    if (!next) {
      return;
    }
    void Haptics.selectionAsync();
    props.onUpdateOptionSelections(next);
  };

  const toggleProvider = (providerKey: string) => {
    setProviderExpansionOverrides((current) => {
      const next = new Set(current);
      if (!next.delete(providerKey)) {
        next.add(providerKey);
      }
      return next;
    });
  };

  const selectModel = (option: ModelOption) => {
    if (isApplied(option)) {
      void Haptics.selectionAsync();
      props.onClose();
      return;
    }
    const resolved = resolveImmediateModelSelection({
      pressed: option,
      groups: props.providerGroups,
      restoreSelection: props.restoreSelection,
    });
    if (!resolved) {
      Dialog.alert(
        gt("Model unavailable"),
        gt("Set up this provider on web or desktop, or select another model."),
      );
      return;
    }
    void Haptics.selectionAsync();
    props.onSelectModel(resolved);
    props.onClose();
  };

  const selectAgent = (agentKey: string) => {
    void Haptics.selectionAsync();
    setSearchQuery("");
    setAccountDropdownOpen(false);
    setFooterPopover(null);
    setSelectedAgentKey(agentKey);
  };

  const switchAccountSelection = (agentKey: string, providerKey: string) => {
    setSelectedAccountByAgent((current) => {
      if (current.get(agentKey) === providerKey) return current;
      const next = new Map(current);
      next.set(agentKey, providerKey);
      return next;
    });
    setAccountDropdownOpen(false);
    const agent = agentGroups.find((candidate) => candidate.key === agentKey);
    const nextAccount = agent?.accounts.find((account) => account.providerKey === providerKey);
    if (!agent || !nextAccount || !displayedModelSelection) {
      return;
    }
    const displayedBelongsToAgent = agent.accounts.some(
      (account) => account.providerKey === displayedModelSelection.instanceId,
    );
    if (displayedBelongsToAgent && displayedModelSelection.instanceId !== nextAccount.providerKey) {
      const target = resolveTargetModelForAccountSwitch(nextAccount, displayedModelSelection);
      if (target) {
        const resolved = resolveImmediateModelSelection({
          pressed: target,
          groups: props.providerGroups,
          restoreSelection: props.restoreSelection,
        });
        if (resolved) {
          props.onSelectModel(resolved);
        }
      }
    }
  };

  const selectAccount = (agentKey: string, providerKey: string) => {
    void Haptics.selectionAsync();
    switchAccountSelection(agentKey, providerKey);
  };

  const selectAutoAccount = (agentKey: string) => {
    if (!props.environmentId || !canWriteSettings) return;
    void Haptics.selectionAsync();
    if (!autoSwitchEnabled) {
      void saveSettings({
        environmentId: props.environmentId,
        input: { patch: { autoSwitchProviderAccounts: true } },
      });
    }
    const agent = agentGroups.find((candidate) => candidate.key === agentKey);
    if (!agent) {
      setAccountDropdownOpen(false);
      return;
    }
    const currentAccount = resolveActiveAccountForAgent({
      agent,
      preferredProviderKey: selectedAccountByAgent.get(agent.key),
      displayedModelSelection,
    });
    const bestAccount = resolveAutoSwitchAccountForAgent({
      agent,
      currentAccount,
    });
    if (bestAccount && bestAccount.providerKey !== currentAccount?.providerKey) {
      switchAccountSelection(agentKey, bestAccount.providerKey);
    } else {
      setAccountDropdownOpen(false);
    }
  };

  const environmentId = props.environmentId;
  // Like the web picker's open tab: scanning every provider would spawn a probe per provider.
  const scannedInstanceId = activeAccount
    ? ProviderInstanceId.make(activeAccount.providerKey)
    : props.providerInstanceId;
  const workspaceScan =
    props.cwd && scannedInstanceId ? { instanceId: scannedInstanceId, cwd: props.cwd } : null;

  const value = {
    environmentId,
    providerInstanceId: props.providerInstanceId,
    providerGroups,
    agentGroups,
    activeAgentKey,
    activeAgent,
    activeAccount,
    autoSwitchEnabled,
    canWriteSettings,
    canRefreshQuota,
    activeAgentAutoSelected,
    accountDropdownOpen,
    setAccountDropdownOpen,
    accountFilterQuery,
    setAccountFilterQuery,
    footerPopover,
    setFooterPopover,
    selectAgent,
    selectAccount,
    selectAutoAccount,
    manageHidden,
    setManageHidden,
    toggleHidden,
    pendingHiddenKeys,
    runtimeMode: compatibleRuntimeMode,
    runtimeModeChoices,
    onUpdateRuntimeMode: props.onUpdateRuntimeMode,
    displayedDescriptors,
    promptTraits,
    displayedModelSelection,
    reportedModelSelection: props.reportedModelSelection ?? null,
    favoriteKeys,
    favoritesLoaded,
    providerExpansionOverrides,
    searchQuery,
    showLegacy: showLegacyToggle,
    applyOptionChange,
    isApplied,
    selectModel,
    setSearchQuery,
    setShowLegacy: setShowLegacyToggle,
    toggleProvider,
    toggleFavorite,
    onClose: props.onClose,
    workspaceScan,
  } satisfies ThreadSettingsSessionValue;

  return (
    <ThreadSettingsSessionContext.Provider value={value}>
      {environmentId && workspaceScan ? (
        <ProviderWorkspaceSnapshotScan
          key={workspaceScan.instanceId}
          environmentId={environmentId}
          instanceId={workspaceScan.instanceId}
          cwd={workspaceScan.cwd}
        />
      ) : null}
      {props.children}
    </ThreadSettingsSessionContext.Provider>
  );
}

/** A project's own provider config can add models only its workspace scan lists. */
function ProviderWorkspaceSnapshotScan(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
}) {
  useAtomMount(providerWorkspaceSnapshotRefresh(props));
  return null;
}

function useThreadSettingsSession() {
  const value = use(ThreadSettingsSessionContext);
  if (!value) {
    throw new Error("useThreadSettingsSession must be used inside ThreadSettingsSessionProvider.");
  }
  return value;
}

type ThreadSettingsCatalogItem =
  | {
      readonly kind: "subProvider";
      readonly key: string;
      readonly expansionKey: string;
      readonly label: string;
      readonly detail: string | undefined;
      readonly collapsed: boolean;
      readonly modelCount: number;
    }
  | {
      readonly kind: "model";
      readonly key: string;
      readonly option: ModelOption;
      readonly showProviderIcon: boolean;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    }
  | {
      readonly kind: "legacyToggle";
      readonly key: string;
      readonly expanded: boolean;
      readonly hiddenLegacyCount: number;
    }
  | {
      readonly kind: "notice";
      readonly key: string;
      readonly text: string;
    }
  | {
      readonly kind: "sharing";
      readonly key: "sharing";
    }
  | {
      readonly kind: "empty";
      readonly key: "empty";
    };

function accountStatusDotClass(account: AgentAccountEntry): string {
  if (account.status === "error" || account.status === "disabled") return "bg-foreground-muted/40";
  if (account.quotaExhausted || account.status === "warning") return "bg-amber-500";
  return "bg-emerald-500";
}

function ProviderIconRail() {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const displayedInstanceId = session.displayedModelSelection?.instanceId ?? null;
  const isSearching = session.searchQuery.trim().length > 0;

  return (
    <View
      collapsable={false}
      className="min-h-0 w-[52px] shrink-0 overflow-hidden border-r border-border-subtle bg-subtle/45"
    >
      <ScrollView
        className="min-h-0 flex-1"
        style={{ flex: 1 }}
        alwaysBounceVertical
        nestedScrollEnabled
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ alignItems: "center", paddingTop: 6, paddingBottom: 8, gap: 4 }}
      >
        <View className="relative w-full items-center">
          {!isSearching && session.activeAgentKey === FAVORITES_AGENT_KEY ? (
            <View className="absolute left-0 top-2.5 h-6 w-[3px] rounded-r-full bg-primary" />
          ) : null}
          <Pressable
            accessibilityLabel={gt("Favorites")}
            accessibilityRole="tab"
            accessibilityState={{
              selected: !isSearching && session.activeAgentKey === FAVORITES_AGENT_KEY,
            }}
            onPress={() => session.selectAgent(FAVORITES_AGENT_KEY)}
            className={cn(
              "h-11 w-11 items-center justify-center rounded-xl active:opacity-70",
              !isSearching &&
                session.activeAgentKey === FAVORITES_AGENT_KEY &&
                "border border-border-subtle bg-card",
            )}
          >
            <SymbolView
              name={
                !isSearching && session.activeAgentKey === FAVORITES_AGENT_KEY
                  ? "star.fill"
                  : "star"
              }
              size={18}
              tintColorClassName={
                !isSearching && session.activeAgentKey === FAVORITES_AGENT_KEY
                  ? "accent-icon"
                  : "accent-icon-subtle"
              }
              type="monochrome"
            />
          </Pressable>
        </View>

        <View className="my-1 h-px w-7 bg-border-subtle" />

        {session.agentGroups.map((agent) => {
          const selected = !isSearching && session.activeAgentKey === agent.key;
          const containsActiveModel =
            displayedInstanceId !== null &&
            agent.accounts.some((account) => account.providerKey === displayedInstanceId);
          return (
            <View key={agent.key} className="relative w-full items-center">
              {selected ? (
                <View className="absolute left-0 top-2.5 h-6 w-[3px] rounded-r-full bg-primary" />
              ) : null}
              <Pressable
                accessibilityLabel={
                  agent.accounts.length > 1
                    ? `${agent.label}, ${agent.accounts.length}`
                    : agent.label
                }
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => session.selectAgent(agent.key)}
                className={cn(
                  "h-11 w-11 items-center justify-center rounded-xl active:opacity-70",
                  selected && "border border-border-subtle bg-card",
                )}
              >
                <ProviderIcon iconUrl={agent.iconUrl} provider={agent.driver} size={20} />
                {containsActiveModel && !selected ? (
                  <View className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
                ) : null}
                {agent.accounts.length > 1 ? (
                  <View className="absolute bottom-1 right-1 min-w-[14px] items-center justify-center rounded-full bg-grouped-card px-1">
                    <Text
                      className="font-t3-bold text-foreground-muted tabular-nums"
                      style={{ fontSize: 9, lineHeight: 12 }}
                    >
                      {agent.accounts.length}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            </View>
          );
        })}
      </ScrollView>

      <View className="shrink-0 items-center border-t border-border-subtle py-1.5">
        <Pressable
          accessibilityLabel={gt("Manage hidden models")}
          accessibilityRole="switch"
          accessibilityState={{ checked: session.manageHidden }}
          onPress={() => {
            void Haptics.selectionAsync();
            session.setManageHidden(!session.manageHidden);
          }}
          className={cn(
            "h-10 w-10 items-center justify-center rounded-xl active:opacity-70",
            session.manageHidden && "border border-border-subtle bg-card",
          )}
        >
          <SymbolView
            name={session.manageHidden ? "eye" : "eye.slash"}
            size={16}
            tintColorClassName={session.manageHidden ? "accent-icon" : "accent-icon-subtle"}
            type="monochrome"
          />
        </Pressable>
      </View>
    </View>
  );
}

function RightPaneHeader() {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const refreshProvidersCommand = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [isRefreshingQuota, setIsRefreshingQuota] = useState(false);
  const refreshingQuotaRef = useRef(false);

  const isSearching = session.searchQuery.trim().length > 0;
  if (isSearching) {
    return null;
  }

  if (session.activeAgentKey === FAVORITES_AGENT_KEY) {
    return (
      <View className="min-h-11 shrink-0 flex-row items-center gap-2 border-b border-border-subtle px-3 py-2">
        <SymbolView name="star.fill" size={14} tintColorClassName="accent-icon" type="monochrome" />
        <Text className="text-sm font-t3-semibold text-foreground">{gt("Favorites")}</Text>
      </View>
    );
  }

  const agent = session.activeAgent;
  const account = session.activeAccount;
  if (!agent || !account) {
    return null;
  }

  const isMultiAccount = agent.accounts.length > 1;
  const hasQuota = hasVisibleAccountQuota(account.quota);
  const autoLabel = gt("Auto", { $context: "short label for automatic account switching" });
  const activeIndex = agent.accounts.findIndex((item) => item.providerKey === account.providerKey);

  const handleRefreshAccountQuotas = () => {
    const environmentId = session.environmentId;
    if (!environmentId || !session.canRefreshQuota || refreshingQuotaRef.current) return;
    if (agent.accounts.length === 0) return;

    refreshingQuotaRef.current = true;
    setIsRefreshingQuota(true);
    void Haptics.selectionAsync();
    void Promise.allSettled(
      agent.accounts.map((entry) =>
        refreshProvidersCommand({
          environmentId,
          input: { instanceId: ProviderInstanceId.make(entry.providerKey) },
        }),
      ),
    ).finally(() => {
      refreshingQuotaRef.current = false;
      setIsRefreshingQuota(false);
    });
  };

  const titleContent = (
    <View className="min-w-0 flex-1">
      <View className="flex-row items-center gap-1.5">
        {isMultiAccount && session.activeAgentAutoSelected ? (
          <View className="flex-row items-center gap-1 rounded-md bg-subtle-strong px-1.5 py-0.5">
            <SymbolView
              name="arrow.clockwise"
              size={10}
              tintColorClassName="accent-foreground"
              type="monochrome"
            />
            <Text className="text-3xs font-t3-bold text-foreground">{autoLabel}</Text>
          </View>
        ) : null}
        <View className={cn("h-2 w-2 shrink-0 rounded-full", accountStatusDotClass(account))} />
        <Text
          className={cn(
            "min-w-0 flex-1 text-sm font-t3-semibold",
            isMultiAccount && session.activeAgentAutoSelected
              ? "text-foreground-muted"
              : "text-foreground",
          )}
          numberOfLines={1}
        >
          {isMultiAccount ? account.shortLabel : agent.label}
        </Text>
        {isMultiAccount ? (
          <View className="flex-row items-center gap-1">
            {activeIndex >= 0 ? (
              <Text className="text-3xs font-t3-medium text-foreground-muted tabular-nums">
                {`${activeIndex + 1}/${agent.accounts.length}`}
              </Text>
            ) : null}
            <SymbolView
              name={session.accountDropdownOpen ? "chevron.up" : "chevron.down"}
              size={11}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </View>
        ) : null}
      </View>
      {hasQuota ? <AccountQuotaBadges quota={account.quota} className="mt-1" /> : null}
    </View>
  );

  return (
    <View className="shrink-0 flex-row items-center border-b border-border-subtle">
      {isMultiAccount ? (
        <Pressable
          accessibilityLabel={`${gt("Account")}: ${account.shortLabel}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: session.accountDropdownOpen }}
          onPress={() => {
            void Haptics.selectionAsync();
            session.setAccountDropdownOpen(!session.accountDropdownOpen);
          }}
          className="min-h-11 min-w-0 flex-1 flex-row items-center px-3 py-2 active:bg-subtle/70"
        >
          {titleContent}
        </Pressable>
      ) : (
        <View className="min-h-11 min-w-0 flex-1 flex-row items-center px-3 py-2">
          {titleContent}
        </View>
      )}
      {session.canRefreshQuota ? (
        <Pressable
          accessibilityLabel={gt("Refresh")}
          accessibilityRole="button"
          accessibilityState={{ busy: isRefreshingQuota, disabled: isRefreshingQuota }}
          disabled={isRefreshingQuota}
          onPress={handleRefreshAccountQuotas}
          className={cn(
            "mr-1.5 h-9 w-9 shrink-0 items-center justify-center rounded-lg active:bg-subtle",
            isRefreshingQuota && "opacity-45",
          )}
        >
          <SymbolView
            name="arrow.clockwise"
            size={13}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </Pressable>
      ) : null}
    </View>
  );
}

function InlineAccountDropdown() {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const agent = session.activeAgent;

  if (!session.accountDropdownOpen || !agent || agent.accounts.length <= 1) {
    return null;
  }

  const supportsAutoSwitch = session.environmentId !== null && agentSupportsAutoSwitch(agent);
  const autoSelected = supportsAutoSwitch && session.autoSwitchEnabled;
  const showFilter = agent.accounts.length >= ACCOUNT_FILTER_THRESHOLD;
  const filteredAccounts = filterAgentAccounts(agent.accounts, session.accountFilterQuery);
  const hasFilterQuery = session.accountFilterQuery.trim().length > 0;

  return (
    <View className="absolute inset-0 z-30">
      <Pressable
        accessibilityLabel={gt("Close")}
        accessibilityRole="button"
        onPress={() => session.setAccountDropdownOpen(false)}
        className="absolute inset-0 bg-foreground/15"
      />
      <View
        className="mx-2 mt-1.5 overflow-hidden rounded-2xl border border-border bg-sheet-solid"
        style={[POPOVER_ELEVATION_STYLE, { maxHeight: 264 }]}
      >
        {showFilter ? (
          <View className="border-b border-border-subtle px-2.5 py-2">
            <View className="h-8 flex-row items-center gap-1.5 rounded-lg bg-input px-2">
              <SymbolView
                name="magnifyingglass"
                size={12}
                tintColorClassName="accent-icon-subtle"
                type="monochrome"
              />
              <TextInput
                value={session.accountFilterQuery}
                onChangeText={session.setAccountFilterQuery}
                placeholder={gt("Filter accounts")}
                placeholderTextColorClassName="accent-placeholder"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                className="flex-1 py-0 text-xs text-foreground"
              />
              {hasFilterQuery ? (
                <Pressable
                  accessibilityLabel={gt("Clear")}
                  accessibilityRole="button"
                  onPress={() => session.setAccountFilterQuery("")}
                  className="h-6 w-6 items-center justify-center"
                >
                  <SymbolView
                    name="xmark.circle.fill"
                    size={13}
                    tintColorClassName="accent-icon-subtle"
                    type="monochrome"
                  />
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator
        >
          {supportsAutoSwitch && !hasFilterQuery ? (
            <ChoiceRow
              compact
              label={gt("Auto-switch account")}
              description={gt("Switch to another account when limited")}
              disabled={!session.canWriteSettings}
              selected={autoSelected}
              isLast={filteredAccounts.length === 0}
              labelLeading={
                <SymbolView
                  name="arrow.clockwise"
                  size={12}
                  tintColorClassName="accent-icon-subtle"
                  type="monochrome"
                />
              }
              onPress={() => session.selectAutoAccount(agent.key)}
            />
          ) : null}

          {filteredAccounts.length === 0 ? (
            <View className="items-center px-4 py-5">
              <Text className="text-xs text-foreground-muted">{gt("No matching accounts")}</Text>
            </View>
          ) : (
            filteredAccounts.map((account, index) => {
              const isCurrentAccount = session.activeAccount?.providerKey === account.providerKey;
              const isActiveUnderAuto = autoSelected && isCurrentAccount;
              const activeLabel = isActiveUnderAuto
                ? gt("Active", {
                    $context: "label for the account currently active under automatic switching",
                  })
                : null;
              const hasQuota = hasVisibleAccountQuota(account.quota);
              return (
                <ChoiceRow
                  key={account.providerKey}
                  compact
                  label={account.shortLabel}
                  description={account.secondaryLabel ?? undefined}
                  labelLeading={
                    <View
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        accountStatusDotClass(account),
                      )}
                    />
                  }
                  labelTrailing={
                    activeLabel ? (
                      <View className="shrink-0 rounded-md bg-subtle-strong px-1.5 py-0.5">
                        <Text className="text-3xs font-t3-bold text-foreground-muted">
                          {activeLabel}
                        </Text>
                      </View>
                    ) : undefined
                  }
                  footer={
                    hasQuota ? (
                      <AccountQuotaBadges quota={account.quota} className="mt-1" />
                    ) : undefined
                  }
                  selected={!autoSelected && isCurrentAccount}
                  isLast={index === filteredAccounts.length - 1}
                  onPress={() => session.selectAccount(agent.key, account.providerKey)}
                />
              );
            })
          )}
        </ScrollView>
      </View>
    </View>
  );
}

function InlineSearchInput() {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const hasQuery = session.searchQuery.length > 0;

  return (
    <View className="shrink-0 border-b border-border-subtle px-2.5 py-1.5">
      <View className="h-9 flex-row items-center gap-2 rounded-xl bg-input px-2.5">
        <SymbolView
          name="magnifyingglass"
          size={13}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
        <TextInput
          value={session.searchQuery}
          onChangeText={(text) => {
            if (session.accountDropdownOpen) {
              session.setAccountDropdownOpen(false);
            }
            session.setSearchQuery(text);
          }}
          placeholder={gt("Find a model")}
          placeholderTextColorClassName="accent-placeholder"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel={gt("Find a model")}
          className="flex-1 py-0 text-sm text-foreground"
        />
        {hasQuery ? (
          <Pressable
            accessibilityLabel={gt("Clear model search")}
            accessibilityRole="button"
            onPress={() => session.setSearchQuery("")}
            className="h-7 w-7 items-center justify-center"
          >
            <SymbolView
              name="xmark.circle.fill"
              size={14}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function SubProviderSectionHeader(props: {
  readonly item: Extract<ThreadSettingsCatalogItem, { kind: "subProvider" }>;
}) {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const collapsible = props.item.detail === undefined;

  if (!collapsible) {
    return (
      <View className="mx-3 mt-2 pb-1">
        <Text className="text-xs font-t3-medium text-foreground-muted">{props.item.label}</Text>
        {props.item.detail ? (
          <Text className="text-2xs text-foreground-muted">{props.item.detail}</Text>
        ) : null}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityLabel={gt(
        "{provider}, {count, plural, one {{count} model} other {{count} models}}",
        {
          provider: props.item.label,
          count: props.item.modelCount,
        },
      )}
      accessibilityRole="button"
      accessibilityState={{ expanded: !props.item.collapsed }}
      onPress={() => session.toggleProvider(props.item.expansionKey)}
      className="mx-2 mt-1 min-h-9 flex-row items-center gap-1.5 rounded-lg px-2 active:bg-subtle/70"
    >
      <Text className="flex-1 text-xs font-t3-medium text-foreground-muted" numberOfLines={1}>
        {props.item.label}
      </Text>
      {props.item.collapsed ? (
        <Text className="text-3xs font-t3-medium text-foreground-muted tabular-nums">
          {props.item.modelCount}
        </Text>
      ) : null}
      <SymbolView
        name={props.item.collapsed ? "chevron.down" : "chevron.up"}
        size={11}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}

function modelItems(
  models: ReadonlyArray<ModelOption>,
  options: { readonly showProviderIcon: boolean; readonly showProviderSubtitle: boolean },
): ReadonlyArray<ThreadSettingsCatalogItem> {
  return models.map((option, index) => {
    const decorated =
      options.showProviderSubtitle && !option.subtitle
        ? { ...option, subtitle: option.providerLabel }
        : option;
    return {
      kind: "model" as const,
      key: `model:${option.key}`,
      option: decorated,
      showProviderIcon: options.showProviderIcon,
      isFirst: index === 0,
      isLast: index === models.length - 1,
    };
  });
}

function subProviderCatalogItems(
  session: ThreadSettingsSessionValue,
  group: ProviderGroup,
  models: ReadonlyArray<ModelOption>,
): ReadonlyArray<ThreadSettingsCatalogItem> | null {
  if (
    !group.subProviders?.length ||
    session.searchQuery.trim().length > 0 ||
    session.activeAgentKey === FAVORITES_AGENT_KEY
  ) {
    return null;
  }
  const { ungrouped, groups } = groupModelsBySubProvider(
    models,
    group.subProviders,
    (option) => option.subtitle,
  );
  return [
    ...modelItems(ungrouped, { showProviderIcon: false, showProviderSubtitle: false }),
    ...groups.flatMap(({ subProvider, models: backendModels }) => {
      const expansionKey = `${group.providerKey}:sub-provider:${subProvider.name}`;
      const collapsed =
        subProvider.unavailableReason !== undefined ||
        providerSectionIsCollapsed({
          defaultExpanded: backendModels.some(session.isApplied),
          hasExpansionOverride: session.providerExpansionOverrides.has(expansionKey),
          isNarrowed: false,
        });
      return [
        {
          kind: "subProvider" as const,
          key: `sub-provider:${expansionKey}`,
          expansionKey,
          label: subProvider.name,
          detail: subProvider.unavailableReason,
          collapsed,
          modelCount: backendModels.length,
        },
        ...(collapsed
          ? []
          : modelItems(
              backendModels.map((option) => ({ ...option, subtitle: "" })),
              { showProviderIcon: false, showProviderSubtitle: false },
            )),
      ];
    }),
  ];
}

function buildCompactCatalogItems(
  session: ThreadSettingsSessionValue,
  resolve: MessageResolver,
  locale: string,
): ReadonlyArray<ThreadSettingsCatalogItem> {
  const isSearching = session.searchQuery.trim().length > 0;

  if (isSearching) {
    const matchingModels = favoritesFirst(
      session.providerGroups.flatMap((group) =>
        group.models.filter((model) =>
          modelMatchesCatalogQuery({
            model,
            providerLabel: group.providerLabel,
            query: session.searchQuery,
          }),
        ),
      ),
      session.favoriteKeys,
    );
    const notices = session.providerGroups.flatMap((group) => {
      const notice = group.updateRequired
        ? formatProviderUpdateRequiredNotice(
            group.updateRequired,
            session.searchQuery,
            resolve,
            locale,
          )
        : null;
      return notice
        ? [{ kind: "notice" as const, key: `notice:${group.providerKey}`, text: notice }]
        : [];
    });
    if (matchingModels.length === 0 && notices.length === 0) {
      return [{ kind: "empty", key: "empty" }];
    }
    return [
      ...modelItems(matchingModels, { showProviderIcon: true, showProviderSubtitle: true }),
      ...notices,
    ];
  }

  if (session.activeAgentKey === FAVORITES_AGENT_KEY) {
    const favoriteModels = session.providerGroups.flatMap((group) =>
      group.models.filter((model) => session.favoriteKeys.has(model.key)),
    );
    if (favoriteModels.length === 0) {
      return [{ kind: "empty", key: "empty" }];
    }
    return modelItems(favoriteModels, { showProviderIcon: true, showProviderSubtitle: true });
  }

  const activeAccount = session.activeAccount;
  if (!activeAccount) {
    return [{ kind: "empty", key: "empty" }];
  }

  const group = activeAccount.group;
  const legacyCount = group.models.filter(
    (model) => model.isLegacy && !session.isApplied(model) && !session.favoriteKeys.has(model.key),
  ).length;
  const includeLegacy = session.manageHidden || session.showLegacy;
  const filteredModels = includeLegacy
    ? group.models
    : group.models.filter(
        (model) =>
          !model.isLegacy || session.isApplied(model) || session.favoriteKeys.has(model.key),
      );
  const orderedModels = favoritesFirst(filteredModels, session.favoriteKeys);
  const updateRequiredNotice = group.updateRequired
    ? formatProviderUpdateRequiredNotice(group.updateRequired, "", resolve, locale)
    : null;

  const listBody =
    orderedModels.length > 0
      ? (subProviderCatalogItems(session, group, orderedModels) ??
        modelItems(orderedModels, { showProviderIcon: false, showProviderSubtitle: false }))
      : [];

  const items: ThreadSettingsCatalogItem[] = [
    ...listBody,
    ...(!session.manageHidden && legacyCount > 0
      ? [
          {
            kind: "legacyToggle" as const,
            key: `legacy:${group.providerKey}`,
            expanded: session.showLegacy,
            hiddenLegacyCount: legacyCount,
          },
        ]
      : []),
    ...(updateRequiredNotice
      ? [
          {
            kind: "notice" as const,
            key: `notice:${group.providerKey}`,
            text: updateRequiredNotice,
          },
        ]
      : []),
    { kind: "sharing" as const, key: "sharing" },
  ];

  return listBody.length === 0 && !updateRequiredNotice && legacyCount === 0
    ? [
        { kind: "empty", key: "empty" },
        { kind: "sharing", key: "sharing" },
      ]
    : items;
}

function ModelListPane() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const session = useThreadSettingsSession();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const selectedProvider = session.environmentId
    ? (configs
        .get(session.environmentId)
        ?.providers.find(
          (provider) =>
            provider.instanceId ===
            (session.activeAccount?.providerKey ?? session.providerInstanceId),
        ) ?? null)
    : null;

  const refreshProvidersCommand = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshProviderCatalog = createProviderCatalogRefreshRunner(refreshProvidersCommand);
  const registry = use(RegistryContext);
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = session.environmentId;
    if (!environmentId) return;
    const config = registry.get(environmentServerConfigsAtom).get(environmentId);
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProvidersCommand({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for newly released models when the picker opens
  useEffect(() => {
    refreshModelCatalog();
  }, []);

  const [isRefreshingProviders, setIsRefreshingProviders] = useState(false);
  const refreshProviders = () => {
    if (!session.environmentId || isRefreshingProviders) return;
    setIsRefreshingProviders(true);
    const environmentId = session.environmentId;
    const workspaceScan = session.workspaceScan;
    void refreshProviderCatalog(environmentId)
      .then(async (result) => {
        if (result._tag === "Success" && workspaceScan) {
          await refreshProvidersCommand({
            environmentId,
            input: { ...workspaceScan, fresh: true },
          });
        }
        return result;
      })
      .then((result) => {
        setIsRefreshingProviders(false);
        const error = providerCatalogRefreshError(result);
        if (error) Dialog.alert(gt("Could not refresh models"), error);
      });
  };

  const [listLoaded, setListLoaded] = useState(false);
  const reducedMotion = useReducedMotion();
  const reduceMotionEnabled = useReduceMotionEnabled();
  const animationsReady = listLoaded && !reducedMotion && !reduceMotionEnabled;
  const hasActiveSearch = session.searchQuery.trim().length > 0;
  const listDataKey = hasActiveSearch
    ? "search"
    : `${session.activeAgentKey ?? "none"}:${session.activeAccount?.providerKey ?? "none"}`;
  const listItems = buildCompactCatalogItems(session, m, locale);

  const renderItem = (itemProps: LegendListRenderItemProps<ThreadSettingsCatalogItem>) => {
    const item = itemProps.item;
    let content: ReactNode;

    if (item.kind === "subProvider") {
      content = <SubProviderSectionHeader item={item} />;
    } else if (item.kind === "model") {
      content = (
        <ModelRow
          compact
          isFirst={item.isFirst}
          isLast={item.isLast}
          onPress={() => session.selectModel(item.option)}
          isFavorite={session.favoriteKeys.has(item.option.key)}
          favoritesLoaded={session.favoritesLoaded}
          onToggleFavorite={() => session.toggleFavorite(item.option)}
          onToggleHidden={
            session.manageHidden && item.option.canHide
              ? () => session.toggleHidden(item.option)
              : undefined
          }
          hiddenUpdatePending={session.pendingHiddenKeys.has(item.option.key)}
          leadingIcon={
            item.showProviderIcon ? (
              <ProviderIcon
                iconUrl={item.option.providerIconUrl}
                provider={item.option.providerDriver}
                size={15}
              />
            ) : undefined
          }
          option={item.option}
          selected={session.isApplied(item.option)}
        />
      );
    } else if (item.kind === "legacyToggle") {
      content = (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: item.expanded }}
          onPress={() => {
            void Haptics.selectionAsync();
            session.setShowLegacy(!item.expanded);
          }}
          className="mx-1.5 my-0.5 min-h-10 flex-row items-center justify-between rounded-xl px-2.5 active:bg-subtle"
        >
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {item.expanded
              ? gt("Show less", { $context: "collapses the list of older models" })
              : gt("Show more", { $context: "expands the list of older models" })}
          </Text>
          <SymbolView
            name={item.expanded ? "chevron.up" : "chevron.down"}
            size={11}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </Pressable>
      );
    } else if (item.kind === "notice") {
      content = <Text className="mx-3 my-2 text-2xs text-foreground-muted">{item.text}</Text>;
    } else if (item.kind === "sharing") {
      content = <ChatGptSharingStatus provider={selectedProvider} />;
    } else {
      content = (
        <View className="items-center px-5 py-10">
          <Text className="text-center text-sm text-foreground-muted">
            {session.activeAgentKey === FAVORITES_AGENT_KEY && !hasActiveSearch
              ? gt("No favorite models")
              : hasActiveSearch
                ? gt("No matching models")
                : gt("No available models")}
          </Text>
        </View>
      );
    }

    return (
      <Animated.View
        key={item.key}
        entering={animationsReady ? THREAD_SETTINGS_CATALOG_ENTER_TRANSITION : undefined}
        exiting={animationsReady ? THREAD_SETTINGS_CATALOG_EXIT_TRANSITION : undefined}
      >
        {content}
      </Animated.View>
    );
  };

  return (
    // oxlint-disable-next-line t3code/require-registered-list-scroll -- Sheet content; sheets sit outside workspace columns and keep their own header handling.
    <AnimatedLegendList
      alwaysBounceVertical
      className="flex-1"
      style={{ flex: 1 }}
      nestedScrollEnabled
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 16 }}
      data={listItems}
      dataKey={listDataKey}
      estimatedItemSize={ROW_MIN_HEIGHT.control}
      extraData={animationsReady}
      getItemType={(item) => item.kind}
      itemLayoutAnimation={THREAD_SETTINGS_CATALOG_LAYOUT_TRANSITION}
      keyExtractor={(item) => item.key}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      maintainVisibleContentPosition={THREAD_SETTINGS_MAINTAIN_VISIBLE_CONTENT_POSITION}
      recycleItems
      refreshControl={
        session.environmentId ? (
          <RefreshControl refreshing={isRefreshingProviders} onRefresh={refreshProviders} />
        ) : undefined
      }
      onLoad={() => setListLoaded(true)}
      renderItem={renderItem}
      showsVerticalScrollIndicator
    />
  );
}

function DockedOptionsFooter() {
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const session = useThreadSettingsSession();
  const { reasoningSelect, booleanToggles, secondarySelects } = splitFooterOptionDescriptors(
    session.displayedDescriptors,
  );

  const reasoningChoices = reasoningSelect ? selectableChoices(reasoningSelect) : [];
  const reasoningCurrentValue = reasoningSelect
    ? session.promptTraits.ultrathinkPromptControlled &&
      reasoningSelect.id === session.promptTraits.primarySelectDescriptor?.id
      ? "ultrathink"
      : getProviderOptionCurrentValue(
          reasoningSelect,
          session.displayedModelSelection,
          session.reportedModelSelection,
        )
    : undefined;

  const runtimeLabel = (() => {
    const label = session.runtimeModeChoices.find(
      (choice) => choice.mode === session.runtimeMode,
    )?.label;
    return label === undefined
      ? gt("Runtime", { $context: "agent permission mode setting" })
      : m(label);
  })();

  const handleReasoningPress = (choiceId: string) => {
    if (!reasoningSelect) return;
    if (
      session.promptTraits.ultrathinkInBodyText &&
      reasoningSelect.id === session.promptTraits.primarySelectDescriptor?.id
    ) {
      Dialog.alert(
        gt("Reasoning controlled by prompt"),
        gt('Your prompt contains "ultrathink" in the text. Remove it to change this option.'),
      );
      return;
    }
    session.applyOptionChange(reasoningSelect.id, choiceId);
  };

  const hasSecondaryRow =
    session.runtimeModeChoices.length > 0 ||
    booleanToggles.length > 0 ||
    secondarySelects.length > 0;

  if (!reasoningSelect && !hasSecondaryRow) {
    return <View className="shrink-0" style={{ height: Math.max(insets.bottom, 8) }} />;
  }

  return (
    <View
      collapsable={false}
      className="shrink-0 border-t border-border-subtle bg-subtle/40"
      style={{ paddingBottom: Math.max(insets.bottom, 8) }}
    >
      {reasoningSelect && reasoningChoices.length > 0 ? (
        <View className="flex-row items-center gap-2 px-3 pb-1 pt-2">
          <Text className="shrink-0 text-xs font-t3-medium text-foreground-muted">
            {reasoningSelect.label}
          </Text>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: "center", gap: 4 }}
          >
            {reasoningChoices.map((choice) => {
              const selected = choice.id === reasoningCurrentValue;
              return (
                <Pressable
                  key={choice.id}
                  accessibilityLabel={`${reasoningSelect.label}: ${choice.label}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => handleReasoningPress(choice.id)}
                  className={cn(
                    "min-h-8 items-center justify-center rounded-lg px-2.5 active:opacity-75",
                    selected ? "bg-prominent-action" : "border border-border-subtle bg-card",
                  )}
                >
                  <Text
                    className={cn(
                      "text-xs",
                      selected
                        ? "font-t3-semibold text-prominent-action-foreground"
                        : "font-t3-medium text-foreground-muted",
                    )}
                    numberOfLines={1}
                  >
                    {choice.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {hasSecondaryRow ? (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 12,
            paddingTop: reasoningSelect ? 6 : 8,
            paddingBottom: 4,
          }}
        >
          {session.runtimeModeChoices.length > 0 ? (
            <Pressable
              accessibilityLabel={`${gt("Runtime", { $context: "agent permission mode setting" })}: ${runtimeLabel}`}
              accessibilityRole="button"
              accessibilityState={{ expanded: session.footerPopover?.kind === "runtime" }}
              onPress={() => {
                void Haptics.selectionAsync();
                session.setFooterPopover(
                  session.footerPopover?.kind === "runtime" ? null : { kind: "runtime" },
                );
              }}
              className={cn(
                "min-h-8 flex-row items-center gap-1.5 rounded-full border px-2.5 active:opacity-75",
                session.footerPopover?.kind === "runtime"
                  ? "border-foreground/30 bg-card"
                  : "border-border-subtle bg-card",
              )}
            >
              <SymbolView
                name="slider.horizontal.3"
                size={12}
                tintColorClassName="accent-icon-subtle"
                type="monochrome"
              />
              <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
                {runtimeLabel}
              </Text>
              <SymbolView
                name={session.footerPopover?.kind === "runtime" ? "chevron.down" : "chevron.up"}
                size={10}
                tintColorClassName="accent-icon-subtle"
                type="monochrome"
              />
            </Pressable>
          ) : null}

          {booleanToggles.map((descriptor) => {
            const active = descriptor.currentValue === true;
            const isFast = descriptor.id === "fastMode";
            return (
              <Pressable
                key={descriptor.id}
                accessibilityLabel={descriptor.label}
                accessibilityRole="switch"
                accessibilityState={{ checked: active }}
                onPress={() => session.applyOptionChange(descriptor.id, !active)}
                className={cn(
                  "min-h-8 flex-row items-center gap-1 rounded-full border px-2.5 active:opacity-75",
                  active
                    ? "border-prominent-action bg-prominent-action"
                    : "border-border-subtle bg-card",
                )}
              >
                {isFast ? (
                  <SymbolView
                    name="bolt.circle"
                    size={12}
                    tintColorClassName={
                      active ? "accent-prominent-action-foreground" : "accent-icon-subtle"
                    }
                    type="monochrome"
                  />
                ) : null}
                <Text
                  className={cn(
                    "text-xs",
                    active
                      ? "font-t3-semibold text-prominent-action-foreground"
                      : "font-t3-medium text-foreground-muted",
                  )}
                  numberOfLines={1}
                >
                  {descriptor.label}
                </Text>
              </Pressable>
            );
          })}

          {secondarySelects.map((descriptor) => {
            const open =
              session.footerPopover?.kind === "descriptor" &&
              session.footerPopover.id === descriptor.id;
            const currentLabel = getProviderOptionCurrentLabel(
              descriptor,
              session.displayedModelSelection,
              session.reportedModelSelection,
            );
            return (
              <Pressable
                key={descriptor.id}
                accessibilityLabel={
                  currentLabel ? `${descriptor.label}: ${currentLabel}` : descriptor.label
                }
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  session.setFooterPopover(open ? null : { kind: "descriptor", id: descriptor.id });
                }}
                className={cn(
                  "min-h-8 flex-row items-center gap-1 rounded-full border px-2.5 active:opacity-75",
                  open ? "border-foreground/30 bg-card" : "border-border-subtle bg-card",
                )}
              >
                <Text className="text-xs font-t3-medium text-foreground-muted" numberOfLines={1}>
                  {descriptor.label}
                </Text>
                {currentLabel ? (
                  <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
                    {currentLabel}
                  </Text>
                ) : null}
                <SymbolView
                  name={open ? "chevron.down" : "chevron.up"}
                  size={10}
                  tintColorClassName="accent-icon-subtle"
                  type="monochrome"
                />
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}

function FooterOptionPopover() {
  const gt = useGT();
  const m = useMessages();
  const session = useThreadSettingsSession();
  const popover = session.footerPopover;

  if (!popover) return null;

  const activeDescriptor =
    popover.kind === "descriptor"
      ? session.displayedDescriptors.find(
          (descriptor) => descriptor.type === "select" && descriptor.id === popover.id,
        )
      : undefined;

  const title =
    popover.kind === "runtime"
      ? gt("Runtime", { $context: "agent permission mode setting" })
      : (activeDescriptor?.label ?? gt("Option"));

  const rows =
    popover.kind === "runtime"
      ? session.runtimeModeChoices.map((choice) => ({
          id: choice.mode,
          label: m(choice.label),
          description: choice.disabledReason ?? m(choice.description),
          disabled: choice.disabledReason !== undefined,
          selected: choice.mode === session.runtimeMode,
          onPress: () => {
            void Haptics.selectionAsync();
            session.onUpdateRuntimeMode(choice.mode);
            session.setFooterPopover(null);
          },
        }))
      : activeDescriptor?.type === "select"
        ? selectableChoices(activeDescriptor).map((choice) => ({
            id: choice.id,
            label: choice.label,
            description: choice.description,
            disabled: false,
            selected:
              choice.id ===
              getProviderOptionCurrentValue(
                activeDescriptor,
                session.displayedModelSelection,
                session.reportedModelSelection,
              ),
            onPress: () => {
              session.applyOptionChange(activeDescriptor.id, choice.id);
              session.setFooterPopover(null);
            },
          }))
        : [];

  if (rows.length === 0) return null;

  return (
    <View className="absolute inset-0 z-40 justify-end">
      <Pressable
        accessibilityLabel={gt("Close")}
        accessibilityRole="button"
        onPress={() => session.setFooterPopover(null)}
        className="absolute inset-0 bg-foreground/15"
      />
      <View
        className="mx-3 mb-2 overflow-hidden rounded-2xl border border-border bg-sheet-solid"
        style={[POPOVER_ELEVATION_STYLE, { maxHeight: 248 }]}
      >
        <View className="border-b border-border-subtle px-3.5 py-2">
          <Text className="text-xs font-t3-semibold text-foreground-muted">{title}</Text>
        </View>
        <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {rows.map((row, index) => (
            <ChoiceRow
              key={row.id}
              compact
              label={row.label}
              description={row.description}
              disabled={row.disabled}
              selected={row.selected}
              isLast={index === rows.length - 1}
              onPress={row.onPress}
            />
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

function ThreadSettingsCompactSheet() {
  const session = useThreadSettingsSession();
  const showRail =
    session.agentGroups.length > 1 ||
    session.favoriteKeys.size > 0 ||
    session.activeAgentKey === FAVORITES_AGENT_KEY;

  return (
    // Without collapsable={false}, Android formSheet layout can collapse the flex list wrapper.
    // The right pane renders first in a reversed row so sheet nested-scroll discovery binds to
    // ModelListPane instead of the narrow left ProviderIconRail ScrollView.
    <View collapsable={false} className="flex-1 bg-sheet pt-5">
      <View
        collapsable={false}
        className="relative min-h-0 flex-1 flex-row-reverse overflow-hidden"
      >
        <View collapsable={false} className="min-h-0 min-w-0 flex-1 bg-sheet">
          <RightPaneHeader />
          <View collapsable={false} className="relative min-h-0 flex-1 overflow-hidden">
            <InlineSearchInput />
            <ModelListPane />
            <InlineAccountDropdown />
          </View>
        </View>
        {showRail ? <ProviderIconRail /> : null}
        <FooterOptionPopover />
      </View>
      <DockedOptionsFooter />
    </View>
  );
}

export function ThreadSettingsPickerScreen(props: ThreadSettingsSessionProps) {
  return (
    <ThreadSettingsSessionProvider {...props}>
      <ThreadSettingsCompactSheet />
    </ThreadSettingsSessionProvider>
  );
}

export function ExistingThreadSettingsRouteScreen({
  route,
}: StaticScreenProps<ExistingThreadSettingsRouteParams>) {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  // Reads the same environmentId/threadId params as the Thread route beneath it.
  const { selectedThread, selectedThreadDetailRef, selectedEnvironmentRuntime } =
    useThreadSelection();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  // Streamed text would otherwise re-render the whole model picker on every delta.
  const structure = useQuietThreadStructure(selectedThreadDetailRef);
  const reportedModelSelection = useThreadReportedModelSelection(selectedThreadDetailRef);
  const threadKey = scopedThreadKey(route.params.environmentId, route.params.threadId);
  const draftSettings = useComposerDraftSettings(threadKey);
  const queuedRunEdit = useQueuedRunEdit(threadKey);
  // A queued edit can end while the sheet is open; the prompt then belongs to the thread's draft.
  const draftKey = activeComposerDraftKey(threadKey, route.params.draftKey, queuedRunEdit);
  const prompt = useComposerDraft(draftKey).text;

  if (!selectedThread) {
    return <View className="flex-1 bg-sheet" />;
  }

  const serverConfig = serverConfigForCwd(
    selectedEnvironmentRuntime?.serverConfig ?? null,
    selectedThreadCwd,
  );
  const modelSelection = draftSettings.modelSelection ?? selectedThread.modelSelection;
  const lockedProviderInstanceId = threadAllowsProviderSwitch({
    thread: selectedThread,
    projection: structure?.projection,
  })
    ? undefined
    : modelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfig,
    modelSelection,
    lockedProviderInstanceId,
    selectedThread.projectId,
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === modelSelection.instanceId &&
        option.selection.model === modelSelection.model,
    ) ?? null;
  const updateModelSelection = (selection: ModelSelection) =>
    selectThreadModel(route.params, selection);

  return (
    <ThreadSettingsPickerScreen
      environmentId={selectedThread.environmentId}
      projectId={selectedThread.projectId}
      cwd={selectedThreadCwd}
      providerInstanceId={modelSelection.instanceId}
      {...(lockedProviderInstanceId ? { lockedProviderInstanceId } : {})}
      providerGroups={groupByProvider(modelOptions)}
      selectedModel={modelSelection}
      prompt={prompt}
      onPromptChange={(text) => setComposerDraftText(draftKey, text)}
      reportedModelSelection={reportedModelSelection}
      onSelectModel={(option) =>
        updateModelSelection(
          withStoredThreadModelOptions(
            withRememberedModelOptions(option.selection),
            selectedThread.modelSelection,
          ),
        )
      }
      restoreSelection={withRememberedModelOptions}
      optionDescriptors={resolveProviderOptionDescriptors({
        capabilities: currentModelOption?.capabilities,
        selections: modelSelection.options,
      })}
      onUpdateOptionSelections={(options) => {
        rememberModelOptions(modelSelection.instanceId, modelSelection.model, options ?? []);
        updateModelSelection({ ...modelSelection, options });
      }}
      runtimeMode={draftSettings.runtimeMode ?? selectedThread.runtimeMode}
      onUpdateRuntimeMode={(runtimeMode) => updateComposerDraftSettings(threadKey, { runtimeMode })}
      {...(route.params.initialOpenAccountSwitcher ? { initialOpenAccountSwitcher: true } : {})}
      onClose={() => navigation.goBack()}
    />
  );
}

/** Compact bottom sheet for selecting agent, account, model, and options on a new task draft. */
export function NewTaskThreadSettingsRouteScreen() {
  const flow = useNewTaskFlow();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const optionDescriptors = resolveProviderOptionDescriptors({
    capabilities: flow.selectedModelOption?.capabilities,
    selections: flow.selectedModel?.options,
  });

  return (
    <ThreadSettingsPickerScreen
      environmentId={flow.selectedEnvironmentId}
      projectId={flow.selectedProject?.id ?? null}
      cwd={flow.workspaceCwd}
      {...(flow.selectedModel ? { providerInstanceId: flow.selectedModel.instanceId } : {})}
      providerGroups={flow.providerGroups}
      selectedModel={flow.selectedModel}
      prompt={flow.prompt}
      onPromptChange={flow.setPrompt}
      onSelectModel={(option) => flow.setSelectedModelKey(option.key, option.selection.options)}
      restoreSelection={withRememberedModelOptions}
      optionDescriptors={optionDescriptors}
      onUpdateOptionSelections={flow.setSelectedModelOptions}
      runtimeMode={flow.runtimeMode}
      onUpdateRuntimeMode={flow.setRuntimeMode}
      onClose={() => navigation.goBack()}
    />
  );
}
