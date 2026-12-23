import {
  BotIcon,
  CalendarClockIcon,
  ChartNoAxesColumnIcon,
  ChevronRightIcon,
  CoinsIcon,
  FolderArchiveIcon,
  GiftIcon,
  ImagesIcon,
  KeyRoundIcon,
  LogInIcon,
  MessageSquareHeartIcon,
  NetworkIcon,
  PlugIcon,
  SettingsIcon,
  StoreIcon,
  UserRoundIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { T, useGT } from "gt-react";

import { createEnvironmentFetch } from "~/state/environmentFetch";
import { useEnvironmentHttpBaseUrl, usePrimaryEnvironmentId } from "~/state/environments";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { IssueGlyph } from "../issue/issuePresentation";
import { Badge } from "../ui/badge";

interface SidebarAccountSummary {
  readonly connected: boolean;
  readonly authType: "desktop_oauth" | "personal_api_key" | null;
  readonly user: {
    readonly id: string;
    readonly name: string;
    readonly email: string | null;
    readonly avatarUrl: string | null;
  } | null;
  readonly wallet: {
    readonly balanceCredits: number;
  } | null;
  readonly rechargeUrl: string;
}

const ACCOUNT_STATE_PATH = "/api/extensions/botvis.core/account/state";

export interface BotvisSidebarMoreMenuProps {
  readonly close: () => void;
  readonly pullRequestsSupported: boolean;
  readonly issuesSupported: boolean;
  readonly assetHubEnabled?: boolean;
  readonly onNavigateAccount: () => void;
  readonly onNavigateSettings: () => void;
  readonly onNavigateAgentSettings: () => void;
  readonly onNavigateAssets: () => void;
  readonly onNavigateLocalAssetHub?: () => void;
  readonly onNavigateBotStore: () => void;
  readonly onNavigateOntology: () => void;
  readonly onNavigateSchedules: () => void;
  readonly onNavigateVault: () => void;
  readonly onNavigateUsage: () => void;
  readonly onNavigateFeedback?: () => void;
  readonly onNavigatePullRequests: () => void;
  readonly onNavigateIssues: () => void;
}

export function BotvisSidebarMoreMenu({
  close,
  pullRequestsSupported,
  issuesSupported,
  assetHubEnabled = false,
  onNavigateAccount,
  onNavigateSettings,
  onNavigateAgentSettings,
  onNavigateAssets,
  onNavigateLocalAssetHub,
  onNavigateBotStore,
  onNavigateOntology,
  onNavigateSchedules,
  onNavigateVault,
  onNavigateUsage,
  onNavigateFeedback,
  onNavigatePullRequests,
  onNavigateIssues,
}: BotvisSidebarMoreMenuProps) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(primaryEnvironmentId) ?? "";
  const [account, setAccount] = useState<SidebarAccountSummary | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads live Botvis account and credit summary when the secondary menu opens
  useEffect(() => {
    if (!primaryEnvironmentId) return;
    let cancelled = false;
    const fetcher = createEnvironmentFetch(primaryEnvironmentId);
    void fetcher(`${httpBaseUrl}${ACCOUNT_STATE_PATH}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (cancelled || !json || typeof json !== "object") return;
        const rec = json as { account?: SidebarAccountSummary };
        if (rec.account && typeof rec.account === "object") {
          setAccount(rec.account);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [httpBaseUrl, primaryEnvironmentId]);

  const userInitial = (account?.user?.name?.trim()?.[0] ?? "B").toUpperCase();

  return (
    <div
      data-botvis-sidebar-more-menu=""
      className="mb-2 flex flex-col gap-2.5 border-b border-foreground/7 pb-2.5"
    >
      {/* 1. User Account & Credits Summary Card */}
      <button
        type="button"
        data-track="sidebar.more.account"
        onClick={() => {
          close();
          onNavigateAccount();
        }}
        className="group flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-border/70 bg-muted/35 p-2.5 text-left transition-colors outline-none hover:border-primary/35 hover:bg-muted/65 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {account?.connected && account.user?.avatarUrl ? (
          <img
            src={account.user.avatarUrl}
            alt={account.user.name}
            className="size-8 shrink-0 rounded-full border border-border object-cover"
          />
        ) : (
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary">
            {account?.connected ? userInitial : <UserRoundIcon aria-hidden className="size-4" />}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-foreground">
              {account?.connected
                ? (account.user?.name ?? gt("Botvis Account"))
                : gt("Sign in to Botvis")}
            </span>
            {account?.connected && account.wallet ? (
              <Badge variant="secondary" size="sm" className="shrink-0">
                <CoinsIcon aria-hidden className="mr-0.5 size-2.5" />
                <span className="font-mono tabular-nums">
                  {account.wallet.balanceCredits.toLocaleString()}
                </span>
              </Badge>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-2xs text-muted-foreground">
            {account?.connected
              ? (account.user?.email ?? gt("Credits & connectors ready"))
              : gt("Free 500 credits (¥5) · Ready out of the box")}
          </p>
        </div>
        {account?.connected ? (
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          />
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/30 bg-primary/12 px-1.5 py-0.5 text-2xs font-medium text-primary">
            <GiftIcon aria-hidden className="size-3" />
            <T>Get 500 pts</T>
          </span>
        )}
      </button>

      {/* 2. Primary Workspace Grid (Agent Settings, Asset Hub, Bot Store, Connectors) */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          data-track="sidebar.more.agent_settings"
          onClick={() => {
            close();
            onNavigateAgentSettings();
          }}
          className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-2 text-left transition-colors outline-none hover:border-border hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <BotIcon aria-hidden className="size-3.5" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-foreground">
              <T>Agent Settings</T>
            </div>
            <div className="truncate text-2xs text-muted-foreground">
              <T>Providers &amp; GetToken</T>
            </div>
          </div>
        </button>

        <button
          type="button"
          data-track="sidebar.more.assets"
          onClick={() => {
            close();
            onNavigateAssets();
          }}
          className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-2 text-left transition-colors outline-none hover:border-border hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <ImagesIcon aria-hidden className="size-3.5" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-foreground">
              <T>Asset Hub</T>
            </div>
            <div className="truncate text-2xs text-muted-foreground">
              <T>Media &amp; Copy</T>
            </div>
          </div>
        </button>

        <button
          type="button"
          data-track="sidebar.more.bot_store"
          onClick={() => {
            close();
            onNavigateBotStore();
          }}
          className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-2 text-left transition-colors outline-none hover:border-border hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <StoreIcon aria-hidden className="size-3.5" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-foreground">
              <T>Bot Store</T>
            </div>
            <div className="truncate text-2xs text-muted-foreground">
              <T>Starter Templates</T>
            </div>
          </div>
        </button>

        <button
          type="button"
          data-track="sidebar.more.connectors"
          onClick={() => {
            close();
            onNavigateAccount();
          }}
          className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-2 text-left transition-colors outline-none hover:border-border hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <PlugIcon aria-hidden className="size-3.5" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-foreground">
              <T>Connectors</T>
            </div>
            <div className="truncate text-2xs text-muted-foreground">
              <T>Official Credits &amp; BYOK</T>
            </div>
          </div>
        </button>
      </div>

      {/* 3. Secondary Tools List */}
      <div className="flex flex-col gap-0.5">
        {assetHubEnabled && onNavigateLocalAssetHub ? (
          <button
            type="button"
            data-track="sidebar.more.asset_hub"
            onClick={() => {
              close();
              onNavigateLocalAssetHub();
            }}
            className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <FolderArchiveIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">
              <T>Local Asset Hub</T>
            </span>
          </button>
        ) : null}
        <button
          type="button"
          data-track="sidebar.more.settings"
          onClick={() => {
            close();
            onNavigateSettings();
          }}
          className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <SettingsIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">
            <T>Settings</T>
          </span>
        </button>
        <button
          type="button"
          data-track="sidebar.more.ontology"
          onClick={() => {
            close();
            onNavigateOntology();
          }}
          className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <NetworkIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">
            <T>Ontology &amp; Memory</T>
          </span>
        </button>
        <button
          type="button"
          data-track="sidebar.more.schedules"
          onClick={() => {
            close();
            onNavigateSchedules();
          }}
          className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <CalendarClockIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">
            <T>Scheduled tasks</T>
          </span>
        </button>
        <button
          type="button"
          data-track="sidebar.more.vault"
          onClick={() => {
            close();
            onNavigateVault();
          }}
          className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <KeyRoundIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">
            <T>Secret Vault</T>
          </span>
        </button>
        <button
          type="button"
          data-track="sidebar.more.usage"
          onClick={() => {
            close();
            onNavigateUsage();
          }}
          className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChartNoAxesColumnIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">
            <T>Usage</T>
          </span>
        </button>
        {onNavigateFeedback ? (
          <button
            type="button"
            data-track="sidebar.more.feedback"
            onClick={() => {
              close();
              onNavigateFeedback();
            }}
            className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <MessageSquareHeartIcon
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="truncate">
              <T>Feedback &amp; Support</T>
            </span>
          </button>
        ) : null}
        {pullRequestsSupported ? (
          <button
            type="button"
            data-track="sidebar.more.pull_requests"
            onClick={() => {
              close();
              onNavigatePullRequests();
            }}
            className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <PullRequestGlyph.pullRequest className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">
              <T>Pull requests</T>
            </span>
          </button>
        ) : null}
        {issuesSupported ? (
          <button
            type="button"
            data-track="sidebar.more.issues"
            onClick={() => {
              close();
              onNavigateIssues();
            }}
            className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <IssueGlyph.issue className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">
              {gt("Issues", { $context: "sidebar link to the list of issues" })}
            </span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
