import {
  AuthProvidersManageScope,
  AuthTerminalOperateScope,
  ProviderDriverKind,
  type EnvironmentId,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  CheckCircle2Icon,
  CoinsIcon,
  ExternalLinkIcon,
  LogInIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  TerminalIcon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { usePersistEnvironmentProviderInstanceMutation } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import {
  BOTVIS_CLAUDE_INSTANCE_ID,
  BOTVIS_CODEX_INSTANCE_ID,
  buildBotvisClaudeInstanceConfig,
  buildBotvisCodexInstanceConfig,
  resolveBotvisAccountCliReadiness,
} from "../../onboarding/botvisAccountProviders.logic";
import { resolveOnboardingProviderInstallCommand } from "../../onboarding/providerReadiness.logic";
import { createEnvironmentFetch } from "../../state/environmentFetch";
import { useEnvironmentHttpBaseUrl } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ManagedCliQuickInstallButton } from "../settings/ProviderCliRuntimeControl";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

const ACCOUNT_STATE_PATH = "/api/extensions/botvis.core/account/state";
const ACCOUNT_OAUTH_START_PATH = "/api/extensions/botvis.core/account/oauth/start";
const ACCOUNT_CLI_CREDENTIALS_PATH = "/api/extensions/botvis.core/account/cli-credentials";

interface BotvisAccountSnapshot {
  readonly connected: boolean;
  readonly authType: "desktop_oauth" | "personal_api_key" | null;
  readonly webUrl: string;
  readonly gatewayUrl: string;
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

interface BotvisCliCredentialsPayload {
  readonly apiKey: string;
  readonly codexBaseUrl: string;
  readonly claudeBaseUrl: string;
  readonly balanceCredits: number | null;
}

export interface BotvisAccountQuickStartCardProps {
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly serverConfig: Omit<ServerConfig, "providers"> | null;
  readonly onInstallClaudeCli?: (provider: ServerProvider, command: string) => void;
  readonly compact?: boolean;
}

async function fetchBotvisAccountState(
  environmentId: EnvironmentId,
  httpBaseUrl: string,
): Promise<BotvisAccountSnapshot | null> {
  const fetcher = createEnvironmentFetch(environmentId);
  const res = await fetcher(`${httpBaseUrl}${ACCOUNT_STATE_PATH}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { account?: BotvisAccountSnapshot };
  return json.account ?? null;
}

async function openExternalUrl(url: string): Promise<void> {
  try {
    await ensureLocalApi().shell.openExternal(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export function BotvisAccountQuickStartCard({
  environmentId,
  providers,
  serverConfig,
  onInstallClaudeCli,
  compact = false,
}: BotvisAccountQuickStartCardProps) {
  const gt = useGT();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId) ?? "";
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const startProviderInstall = useAtomCommand(serverEnvironment.startProviderInstall, {
    reportFailure: false,
    reportDefect: false,
  });

  const [account, setAccount] = useState<BotvisAccountSnapshot | null>(null);
  const [available, setAvailable] = useState(false);
  const [startingOAuth, setStartingOAuth] = useState(false);
  const [pendingAuthorizeUrl, setPendingAuthorizeUrl] = useState<string | null>(null);
  const [provisioning, setProvisioning] = useState(false);
  const [provisionError, setProvisionError] = useState<string | null>(null);
  const [provisionedNotice, setProvisionedNotice] = useState<string | null>(null);
  const autoProvisionTriggeredRef = useRef(false);

  const readiness = resolveBotvisAccountCliReadiness({
    providers,
    settings: serverConfig?.settings,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches Botvis account state once per environment on mount
  useEffect(() => {
    let cancelled = false;
    void fetchBotvisAccountState(environmentId, httpBaseUrl)
      .then((next) => {
        if (cancelled || next === null) return;
        setAccount(next);
        setAvailable(true);
      })
      .catch(() => {
        // Extension not available in this environment; keep card hidden.
      });
    return () => {
      cancelled = true;
    };
  }, [environmentId, httpBaseUrl]);

  const provisionBotvisAgents = useEffectEvent(async (options?: { readonly silent?: boolean }) => {
    if (provisioning || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setProvisioning(true);
    setProvisionError(null);
    try {
      const fetcher = createEnvironmentFetch(environmentId);
      const res = await fetcher(`${httpBaseUrl}${ACCOUNT_CLI_CREDENTIALS_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({}),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        credentials?: BotvisCliCredentialsPayload;
        error?: string;
      };
      if (!res.ok || !payload.credentials?.apiKey) {
        throw new Error(payload.error || gt("Could not obtain Botvis CLI credentials. Try again."));
      }

      const creds = payload.credentials;
      const existingInstances = serverConfig?.settings.providerInstances;
      const codexInstance = buildBotvisCodexInstanceConfig({
        codexBaseUrl: creds.codexBaseUrl,
        apiKey: creds.apiKey,
        existing: existingInstances?.[BOTVIS_CODEX_INSTANCE_ID],
      });
      const claudeInstance = buildBotvisClaudeInstanceConfig({
        claudeBaseUrl: creds.claudeBaseUrl,
        apiKey: creds.apiKey,
        existing: existingInstances?.[BOTVIS_CLAUDE_INSTANCE_ID],
      });

      const [codexResult, claudeResult] = await Promise.all([
        persistProviderInstance({
          operation: "upsert",
          instanceId: BOTVIS_CODEX_INSTANCE_ID,
          instance: codexInstance,
        }),
        persistProviderInstance({
          operation: "upsert",
          instanceId: BOTVIS_CLAUDE_INSTANCE_ID,
          instance: claudeInstance,
        }),
      ]);

      if (codexResult._tag === "Failure" && claudeResult._tag === "Failure") {
        throw new Error(gt("Failed to save Botvis Codex and Claude configurations."));
      }

      await refreshProviders({ environmentId, input: {} });

      // Reuse existing host Codex & Claude CLIs when present; auto-download missing CLIs in the background.
      if (!readiness.codex.cliInstalledOnHost) {
        void startProviderInstall({
          environmentId,
          input: { instanceId: BOTVIS_CODEX_INSTANCE_ID },
        });
      }
      if (!readiness.claude.cliInstalledOnHost) {
        void fetcher(
          `${httpBaseUrl}/api/extensions/botvis.core/providers/claude-official/install/start`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({}),
          },
        ).catch(() => {});
      }

      if (creds.balanceCredits !== null) {
        setAccount((prev) =>
          prev
            ? {
                ...prev,
                wallet: { balanceCredits: creds.balanceCredits! },
              }
            : prev,
        );
      }

      const missingCodex = !readiness.codex.cliInstalledOnHost;
      const missingClaude = !readiness.claude.cliInstalledOnHost;
      const message =
        !missingCodex && !missingClaude
          ? gt("Botvis Codex & Claude are configured with isolated sessions.")
          : missingCodex && missingClaude
            ? gt(
                "Botvis account linked. Installing Codex & Claude Code automatically in the background…",
              )
            : missingClaude
              ? gt("Botvis account linked. Installing Claude Code automatically in the background…")
              : gt("Botvis account linked. Installing Codex CLI automatically in the background…");
      setProvisionedNotice(message);

      if (!options?.silent) {
        toastManager.add({
          type: "success",
          title: gt("Botvis account ready"),
          description: message,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setProvisionError(msg);
    } finally {
      setProvisioning(false);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls loopback OAuth completion and auto-configures isolated Codex & Claude once signed in
  useEffect(() => {
    if (!pendingAuthorizeUrl) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void fetchBotvisAccountState(environmentId, httpBaseUrl)
        .then((fresh) => {
          if (cancelled || !fresh?.connected) return;
          setAccount(fresh);
          setPendingAuthorizeUrl(null);
          if (!autoProvisionTriggeredRef.current) {
            autoProvisionTriggeredRef.current = true;
            void provisionBotvisAgents();
          }
        })
        .catch(() => {});
    }, 1_500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [environmentId, httpBaseUrl, pendingAuthorizeUrl]);

  if (!available || account === null) {
    return null;
  }

  const platformOs = serverConfig?.environment.platform.os ?? "darwin";
  const claudeInstallCommand = resolveOnboardingProviderInstallCommand("claudeAgent", platformOs);
  const claudeInstallProvider =
    readiness.claude.botvisProvider ??
    providers?.find((candidate) => candidate.driver === "claudeAgent");

  const handleStartSignIn = async () => {
    if (startingOAuth) return;
    setStartingOAuth(true);
    setProvisionError(null);
    try {
      const fetcher = createEnvironmentFetch(environmentId);
      const res = await fetcher(`${httpBaseUrl}${ACCOUNT_OAUTH_START_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        authorizeUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.authorizeUrl) {
        throw new Error(data.error || gt("Could not start Botvis sign-in."));
      }
      setPendingAuthorizeUrl(data.authorizeUrl);
      await openExternalUrl(data.authorizeUrl);
    } catch (err) {
      setProvisionError(err instanceof Error ? err.message : String(err));
    } finally {
      setStartingOAuth(false);
    }
  };

  return (
    <section
      data-botvis-account-quickstart=""
      className={
        compact
          ? "space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5"
          : "mt-5 space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <CoinsIcon aria-hidden className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                {account.connected ? (
                  (account.user?.name ?? gt("Botvis Account"))
                ) : (
                  <T>Sign in to Botvis & claim starter credits</T>
                )}
              </h2>
              {account.connected ? (
                <Badge variant="success" size="sm">
                  <CoinsIcon aria-hidden className="size-3" />
                  {gt("{credits} credits", { credits: account.wallet?.balanceCredits ?? 0 })}
                </Badge>
              ) : (
                <Badge variant="info" size="sm">
                  <T>Recommended · Free credits</T>
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {account.connected ? (
                <T>
                  Activate Codex & Claude Code with your Botvis credits. Existing local CLIs are
                  reused automatically with isolated session directories.
                </T>
              ) : (
                <T>
                  Sign in with your Botvis official account to receive starter credits and enable
                  Codex & Claude Code in one step. Existing local CLIs are reused with isolated
                  sessions so your native setup stays untouched.
                </T>
              )}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!account.connected ? (
            pendingAuthorizeUrl ? (
              <>
                <Button size="xs" variant="secondary" disabled>
                  <Spinner size="sm" aria-hidden role={undefined} />
                  <T>Waiting for sign-in…</T>
                </Button>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => void openExternalUrl(pendingAuthorizeUrl)}
                >
                  <ExternalLinkIcon aria-hidden />
                  <T>Reopen browser</T>
                </Button>
              </>
            ) : (
              <Button
                size="xs"
                variant="default"
                disabled={startingOAuth}
                onClick={() => void handleStartSignIn()}
              >
                {startingOAuth ? (
                  <Spinner size="sm" aria-hidden role={undefined} />
                ) : (
                  <LogInIcon aria-hidden />
                )}
                <T>Sign in to Botvis</T>
              </Button>
            )
          ) : (
            <Button
              size="xs"
              variant={readiness.allConfigured ? "outline" : "default"}
              disabled={provisioning || !canManageProviders}
              onClick={() => void provisionBotvisAgents()}
            >
              {provisioning ? (
                <Spinner size="sm" aria-hidden role={undefined} />
              ) : (
                <RefreshCwIcon aria-hidden />
              )}
              {readiness.allConfigured
                ? gt("Resync Codex & Claude")
                : gt("Enable Codex & Claude with credits")}
            </Button>
          )}
        </div>
      </div>

      {account.connected &&
      (readiness.codex.botvisConfigured || readiness.claude.botvisConfigured) ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {/* Codex · Botvis isolated row */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/90 px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <ProviderInstanceIcon
                driverKind={ProviderDriverKind.make("codex")}
                displayName="Codex · Botvis"
                iconClassName="size-4"
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-foreground">Codex · Botvis</p>
                <p className="flex items-center gap-1 truncate text-2xs text-muted-foreground">
                  <ShieldCheckIcon
                    aria-hidden
                    className="size-3 shrink-0 text-success-foreground"
                  />
                  <span className="truncate">
                    {readiness.codex.cliInstalledOnHost
                      ? gt("Reusing local CLI · Isolated ({path})", {
                          path: readiness.codex.isolatedHomePath,
                        })
                      : gt("Isolated ({path})", { path: readiness.codex.isolatedHomePath })}
                  </span>
                </p>
              </div>
            </div>
            <div className="shrink-0">
              {readiness.codex.cliInstalledOnHost ? (
                <Badge variant="success" size="sm">
                  <CheckCircle2Icon aria-hidden className="size-3" />
                  <T>Ready</T>
                </Badge>
              ) : (
                <ManagedCliQuickInstallButton
                  environmentId={environmentId}
                  instanceId={BOTVIS_CODEX_INSTANCE_ID}
                  providerLabel="Codex"
                  mode="install"
                  onSuccess={() => void refreshProviders({ environmentId, input: {} })}
                />
              )}
            </div>
          </div>

          {/* Claude Code · Botvis isolated row */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/90 px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <ProviderInstanceIcon
                driverKind={ProviderDriverKind.make("claudeAgent")}
                displayName="Claude Code · Botvis"
                iconClassName="size-4"
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-foreground">Claude Code · Botvis</p>
                <p className="flex items-center gap-1 truncate text-2xs text-muted-foreground">
                  <ShieldCheckIcon
                    aria-hidden
                    className="size-3 shrink-0 text-success-foreground"
                  />
                  <span className="truncate">
                    {readiness.claude.cliInstalledOnHost
                      ? gt("Reusing local CLI · Isolated ({path})", {
                          path: readiness.claude.isolatedHomePath,
                        })
                      : gt("Isolated ({path})", { path: readiness.claude.isolatedHomePath })}
                  </span>
                </p>
              </div>
            </div>
            <div className="shrink-0">
              {readiness.claude.cliInstalledOnHost ? (
                <Badge variant="success" size="sm">
                  <CheckCircle2Icon aria-hidden className="size-3" />
                  <T>Ready</T>
                </Badge>
              ) : onInstallClaudeCli && claudeInstallProvider && canOperateTerminal ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onInstallClaudeCli(claudeInstallProvider, claudeInstallCommand)}
                >
                  <TerminalIcon aria-hidden />
                  <T>Install CLI</T>
                </Button>
              ) : (
                <Badge variant="warning" size="sm">
                  <T>CLI needed</T>
                </Badge>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {provisionedNotice ? (
        <p className="text-2xs text-success-foreground">{provisionedNotice}</p>
      ) : null}
      {provisionError ? (
        <p role="alert" className="text-2xs text-destructive">
          {provisionError}
        </p>
      ) : null}
    </section>
  );
}
