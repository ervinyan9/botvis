import { useEffect, useState } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  CheckCircle2Icon,
  ExternalLinkIcon,
  GlobeIcon,
  KeyRoundIcon,
  PlugZapIcon,
  RefreshCwIcon,
  ZapIcon,
} from "lucide-react";
import { useGT } from "gt-react";

import { createEnvironmentFetch } from "~/state/environmentFetch";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

type RoutePreset = "cn" | "global" | "custom";

interface GetTokenStatusPayload {
  configuredCodexInstanceId: string | null;
  configuredClaudeInstanceId: string | null;
  detectedLocalGetTokenSwitch: {
    codex: boolean;
    claude: boolean;
    codexBaseUrl?: string | null;
    claudeBaseUrl?: string | null;
  };
  defaultCnBaseUrl: string;
  defaultGlobalBaseUrl: string;
  consoleUrl: string;
  webOrigin: string;
}

interface GetTokenTestPayload {
  ok: boolean;
  baseUrl: string;
  latencyMs: number;
  codexReachable: boolean;
  claudeReachable: boolean;
  modelsCount: number;
  sampleModels: string[];
  error: string | null;
}

const GETTOKEN_BASE = "/api/extensions/botvis.core/providers/gettoken";

export interface GetTokenIntegrationCardProps {
  readonly environmentId: EnvironmentId;
  readonly disabled?: boolean;
  readonly onConfigured?: () => void;
}

export function GetTokenIntegrationCard({
  environmentId,
  disabled = false,
  onConfigured,
}: GetTokenIntegrationCardProps) {
  const gt = useGT();
  const baseUrl = useEnvironmentHttpBaseUrl(environmentId) ?? "";

  const [status, setStatus] = useState<GetTokenStatusPayload | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [routePreset, setRoutePreset] = useState<RoutePreset>("cn");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [portalToken, setPortalToken] = useState("");
  const [showPortalExchange, setShowPortalExchange] = useState(false);
  const [configureCodex, setConfigureCodex] = useState(true);
  const [configureClaude, setConfigureClaude] = useState(true);
  const [claudeAuthHeader, setClaudeAuthHeader] = useState<
    "ANTHROPIC_AUTH_TOKEN" | "ANTHROPIC_API_KEY"
  >("ANTHROPIC_AUTH_TOKEN");

  const [testing, setTesting] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const [exchanging, setExchanging] = useState(false);
  const [testResult, setTestResult] = useState<GetTokenTestPayload | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const envFetch = async (path: string, init?: RequestInit) => {
    const fetcher = createEnvironmentFetch(environmentId);
    const res = await fetcher(`${baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...init?.headers,
      },
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(String(json.error ?? `Request failed (${res.status})`));
    }
    return json;
  };

  const refreshStatus = async () => {
    try {
      const json = await envFetch(`${GETTOKEN_BASE}/status`, { method: "GET" });
      if (json.status && typeof json.status === "object") {
        setStatus(json.status as GetTokenStatusPayload);
      }
    } catch {
      // Ignore if Botvis extension routes are unavailable on remote non-Botvis host.
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads GetToken integration status from the target environment host on mount
  useEffect(() => {
    let cancelled = false;
    const fetcher = createEnvironmentFetch(environmentId);
    void fetcher(`${baseUrl}${GETTOKEN_BASE}/status`, {
      method: "GET",
      headers: { Accept: "application/json" },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (cancelled || !json || typeof json !== "object") return;
        const rec = json as Record<string, unknown>;
        if (rec.status && typeof rec.status === "object") {
          setStatus(rec.status as GetTokenStatusPayload);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [baseUrl, environmentId]);

  const handlePortalExchange = async () => {
    if (!portalToken.trim()) return;
    setExchanging(true);
    setFeedback(null);
    try {
      const json = await envFetch(`${GETTOKEN_BASE}/portal-login`, {
        method: "POST",
        body: JSON.stringify({ loginToken: portalToken.trim() }),
      });
      const exchanged = json.exchanged as {
        apiKey?: string;
        baseUrl?: string;
        user?: { name?: string };
      };
      if (exchanged?.apiKey) {
        setApiKey(exchanged.apiKey);
        if (exchanged.baseUrl) {
          if (exchanged.baseUrl.includes("api.gettoken.dev")) {
            setRoutePreset("global");
          } else if (exchanged.baseUrl.includes("api.clawto.link")) {
            setRoutePreset("cn");
          } else {
            setRoutePreset("custom");
            setCustomBaseUrl(exchanged.baseUrl);
          }
        }
        setPortalToken("");
        setShowPortalExchange(false);
        setFeedback({
          kind: "ok",
          text: gt("Imported GetToken API key for {user}.", {
            user: exchanged.user?.name ?? "GetToken",
          }),
        });
      }
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExchanging(false);
    }
  };

  const handleTest = async () => {
    if (!apiKey.trim()) {
      setFeedback({ kind: "error", text: gt("Enter your GetToken API key first.") });
      return;
    }
    setTesting(true);
    setFeedback(null);
    setTestResult(null);
    try {
      const json = await envFetch(`${GETTOKEN_BASE}/test`, {
        method: "POST",
        body: JSON.stringify({
          apiKey: apiKey.trim(),
          routePreset,
          ...(routePreset === "custom" ? { baseUrl: customBaseUrl.trim() } : {}),
          claudeAuthHeader,
        }),
      });
      setTestResult(json.result as GetTokenTestPayload);
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleConfigure = async () => {
    if (!apiKey.trim()) {
      setFeedback({ kind: "error", text: gt("Enter your GetToken API key first.") });
      return;
    }
    if (!configureCodex && !configureClaude) {
      setFeedback({ kind: "error", text: gt("Select at least Codex or Claude Code.") });
      return;
    }
    setConfiguring(true);
    setFeedback(null);
    try {
      await envFetch(`${GETTOKEN_BASE}/configure`, {
        method: "POST",
        body: JSON.stringify({
          apiKey: apiKey.trim(),
          routePreset,
          ...(routePreset === "custom" ? { baseUrl: customBaseUrl.trim() } : {}),
          configureCodex,
          configureClaude,
          claudeAuthHeader,
        }),
      });
      await refreshStatus();
      setFeedback({
        kind: "ok",
        text: gt(
          "GetToken relay configured for selected providers. Isolated instances are now ready.",
        ),
      });
      onConfigured?.();
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setConfiguring(false);
    }
  };

  const isConfigured = Boolean(
    status?.configuredCodexInstanceId || status?.configuredClaudeInstanceId,
  );

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-border/80 bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <ZapIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">GetToken</span>
              <Badge variant={isConfigured ? "success" : "secondary"} size="sm">
                {isConfigured ? gt("Connected") : gt("One-click Relay")}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {gt(
                "One-click Codex & Claude Code relay setup via GetToken (independent from Botvis capability credits).",
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={status?.consoleUrl ?? "https://gettoken.dev/zh-CN/console/api-keys"}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <span>{gt("Get API Key")}</span>
            <ExternalLinkIcon className="size-3" />
          </a>
          <Button
            size="xs"
            variant={expanded ? "secondary" : "default"}
            disabled={disabled}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <PlugZapIcon className="size-3.5" />
            <span>
              {expanded ? gt("Hide") : isConfigured ? gt("Reconfigure") : gt("Configure")}
            </span>
          </Button>
        </div>
      </div>

      {expanded ? (
        <div className="space-y-3 border-t border-border/60 bg-muted/20 px-4 py-3.5">
          {feedback ? (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                feedback.kind === "error"
                  ? "border-destructive/35 bg-destructive/10 text-destructive-foreground"
                  : "border-primary/30 bg-primary/8 text-foreground"
              }`}
            >
              {feedback.text}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <label className="inline-flex items-center gap-1 text-xs font-medium text-foreground">
                <GlobeIcon className="size-3 text-muted-foreground" />
                {gt("Relay Route")}
              </label>
              <Select
                value={routePreset}
                disabled={disabled}
                onValueChange={(v) => {
                  if (v === "cn" || v === "global" || v === "custom") {
                    setRoutePreset(v);
                  }
                }}
              >
                <SelectTrigger size="sm">
                  <SelectValue>
                    {routePreset === "cn"
                      ? gt("China Optimized (api.clawto.link)")
                      : routePreset === "global"
                        ? gt("Global (api.gettoken.dev)")
                        : gt("Custom URL")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="start">
                  <SelectItem value="cn">
                    {gt("China Optimized (https://api.clawto.link)")}
                  </SelectItem>
                  <SelectItem value="global">{gt("Global (https://api.gettoken.dev)")}</SelectItem>
                  <SelectItem value="custom">{gt("Custom Relay URL")}</SelectItem>
                </SelectPopup>
              </Select>
            </div>

            {routePreset === "custom" ? (
              <div className="grid gap-1">
                <label className="text-xs font-medium text-foreground">
                  {gt("Custom Base URL")}
                </label>
                <Input
                  size="sm"
                  font="mono"
                  value={customBaseUrl}
                  onChange={(e) => setCustomBaseUrl(e.target.value)}
                  placeholder="https://api.clawto.link"
                />
              </div>
            ) : (
              <div className="grid gap-1">
                <label className="text-xs font-medium text-foreground">
                  {gt("Claude Auth Header")}
                </label>
                <Select
                  value={claudeAuthHeader}
                  disabled={disabled}
                  onValueChange={(v) => {
                    if (v === "ANTHROPIC_AUTH_TOKEN" || v === "ANTHROPIC_API_KEY") {
                      setClaudeAuthHeader(v);
                    }
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>{claudeAuthHeader}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="start">
                    <SelectItem value="ANTHROPIC_AUTH_TOKEN">
                      {gt("ANTHROPIC_AUTH_TOKEN (Bearer)")}
                    </SelectItem>
                    <SelectItem value="ANTHROPIC_API_KEY">
                      {gt("ANTHROPIC_API_KEY (x-api-key)")}
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            )}
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-1 text-xs font-medium text-foreground">
                <KeyRoundIcon className="size-3 text-muted-foreground" />
                {gt("GetToken API Key")}
              </label>
              <button
                type="button"
                onClick={() => setShowPortalExchange((prev) => !prev)}
                className="cursor-pointer text-2xs text-primary hover:underline"
              >
                {showPortalExchange
                  ? gt("Hide Portal Token Login")
                  : gt("Or import via GetToken Portal Token")}
              </button>
            </div>
            <Input
              size="sm"
              type="password"
              font="mono"
              disabled={disabled}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
            />
          </div>

          {showPortalExchange ? (
            <div className="flex gap-2 rounded-lg border border-border bg-background/80 p-2.5">
              <Input
                size="sm"
                type="password"
                font="mono"
                value={portalToken}
                onChange={(e) => setPortalToken(e.target.value)}
                placeholder={gt("Paste GetToken Desktop Login Token")}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!portalToken.trim() || exchanging}
                onClick={() => void handlePortalExchange()}
              >
                {exchanging ? gt("Importing...") : gt("Fetch Key")}
              </Button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <Checkbox
                  checked={configureCodex}
                  onCheckedChange={(checked) => setConfigureCodex(Boolean(checked))}
                />
                <span>Codex</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <Checkbox
                  checked={configureClaude}
                  onCheckedChange={(checked) => setConfigureClaude(Boolean(checked))}
                />
                <span>Claude Code</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={disabled || testing || !apiKey.trim()}
                onClick={() => void handleTest()}
              >
                <RefreshCwIcon className={`size-3.5 ${testing ? "animate-spin" : ""}`} />
                <span>{gt("Test Connectivity")}</span>
              </Button>
              <Button
                size="xs"
                disabled={disabled || configuring || !apiKey.trim()}
                onClick={() => void handleConfigure()}
              >
                <CheckCircle2Icon className="size-3.5" />
                <span>{configuring ? gt("Applying...") : gt("Configure Providers")}</span>
              </Button>
            </div>
          </div>

          {testResult ? (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                testResult.ok
                  ? "border-primary/30 bg-primary/8 text-foreground"
                  : "border-destructive/35 bg-destructive/10 text-destructive-foreground"
              }`}
            >
              {testResult.ok ? (
                <div className="space-y-1">
                  <div className="font-medium">
                    {gt(
                      "Connected {url} ({latency}ms) · Codex: {codex} · Claude: {claude} · {count} models",
                      {
                        url: testResult.baseUrl,
                        latency: testResult.latencyMs,
                        codex: testResult.codexReachable ? "OK" : "N/A",
                        claude: testResult.claudeReachable ? "OK" : "N/A",
                        count: testResult.modelsCount,
                      },
                    )}
                  </div>
                  {testResult.sampleModels.length > 0 ? (
                    <div className="font-mono text-2xs text-muted-foreground">
                      {testResult.sampleModels.join(", ")}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div>{testResult.error ?? gt("Connectivity test failed")}</div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
