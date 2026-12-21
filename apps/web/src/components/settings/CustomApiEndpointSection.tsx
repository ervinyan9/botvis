import type { EnvironmentId, ProviderDriverKind, SecretReference } from "@t3tools/contracts";
import { GlobeIcon, KeyRoundIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SecretSourceInput, type SecretSource } from "./SecretSourceInput";

export type ClaudeCustomAuthHeader = "ANTHROPIC_AUTH_TOKEN" | "ANTHROPIC_API_KEY";

export interface CustomApiEndpointDraft {
  readonly displayName: string;
  readonly apiBaseUrl: string;
  readonly apiKey: string | SecretReference;
  readonly apiKeyValid: boolean;
  readonly claudeAuthHeader: ClaudeCustomAuthHeader;
  readonly defaultModel: string;
}

export const DEFAULT_CUSTOM_API_ENDPOINT_DRAFT: CustomApiEndpointDraft = {
  displayName: "",
  apiBaseUrl: "",
  apiKey: "",
  apiKeyValid: true,
  claudeAuthHeader: "ANTHROPIC_AUTH_TOKEN",
  defaultModel: "",
};

export function isValidCustomApiBaseUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  const parsed = URL.parse(trimmed);
  return parsed !== null && /^https?:$/.test(parsed.protocol) && parsed.hostname.length > 0;
}

export function hasCustomApiKeyValue(value: string | SecretReference): boolean {
  return typeof value === "string" ? value.trim().length > 0 : value.reference.trim().length > 0;
}

export function deriveCustomEndpointDefaultLabel(
  driver: ProviderDriverKind,
  providerLabel: string,
  apiBaseUrl: string,
): string {
  const trimmed = apiBaseUrl.trim();
  if (trimmed) {
    const parsed = URL.parse(trimmed);
    if (parsed && parsed.host) {
      const isOfficial =
        (driver === "codex" && parsed.hostname === "api.openai.com") ||
        (driver === "claudeAgent" && parsed.hostname === "api.anthropic.com");
      if (!isOfficial) {
        return `${providerLabel} - ${parsed.host}`;
      }
    }
  }
  return `${providerLabel} API`;
}

interface CustomApiEndpointSectionProps {
  readonly driver: ProviderDriverKind;
  readonly draft: CustomApiEndpointDraft;
  readonly disabled: boolean;
  readonly showErrors: boolean;
  readonly secretSources: ReadonlyArray<SecretSource>;
  readonly environmentId: EnvironmentId;
  readonly onChange: (next: CustomApiEndpointDraft) => void;
}

export function CustomApiEndpointSection({
  driver,
  draft,
  disabled,
  showErrors,
  secretSources,
  environmentId,
  onChange,
}: CustomApiEndpointSectionProps) {
  const gt = useGT();
  const isCodex = driver === "codex";
  const isClaude = driver === "claudeAgent";
  const hasBaseUrlError = !isValidCustomApiBaseUrl(draft.apiBaseUrl);
  const missingApiKey = !hasCustomApiKeyValue(draft.apiKey);

  return (
    <div className="grid min-w-0 gap-3 rounded-lg border border-border/70 bg-muted/30 p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <KeyRoundIcon aria-hidden className="size-3.5" />
        </span>
        <div className="min-w-0">
          <div className="text-xs font-medium text-foreground">
            <T>API key &amp; custom endpoint</T>
          </div>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {isCodex
              ? gt(
                  "Connect a third-party OpenAI-compatible relay or OpenAI API key in an isolated profile without modifying ~/.codex.",
                )
              : gt(
                  "Connect a third-party Claude relay or Anthropic API key in an isolated profile without modifying ~/.claude.",
                )}
          </p>
        </div>
      </div>

      <div className="grid items-start gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <label
            htmlFor={`custom-api-name-${driver}`}
            className="text-xs font-medium text-foreground"
          >
            <T>Display name</T>
          </label>
          <Input
            id={`custom-api-name-${driver}`}
            size="sm"
            disabled={disabled}
            placeholder={isCodex ? gt("e.g. Codex Relay") : gt("e.g. Claude Relay")}
            value={draft.displayName}
            onChange={(event) => onChange({ ...draft, displayName: event.target.value })}
          />
        </div>

        <div className="grid gap-1.5">
          <label
            htmlFor={`custom-api-base-url-${driver}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-foreground"
          >
            <GlobeIcon aria-hidden className="size-3 text-muted-foreground" />
            <T>API base URL</T>
          </label>
          <Input
            id={`custom-api-base-url-${driver}`}
            size="sm"
            font="mono"
            disabled={disabled}
            spellCheck={false}
            autoComplete="off"
            placeholder={isCodex ? "https://api.example.com/v1" : "https://api.example.com"}
            value={draft.apiBaseUrl}
            aria-invalid={hasBaseUrlError}
            onChange={(event) => onChange({ ...draft, apiBaseUrl: event.target.value })}
          />
          {hasBaseUrlError ? (
            <p className="text-2xs text-destructive">
              {gt("Enter a valid http:// or https:// base URL.")}
            </p>
          ) : (
            <p className="text-2xs text-muted-foreground">
              {isCodex
                ? gt(
                    "Leave blank for https://api.openai.com/v1. Relays discover models via /v1/models.",
                  )
                : gt(
                    "Leave blank for official Anthropic API. Relays discover models via /v1/models.",
                  )}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-1.5">
        <label htmlFor={`custom-api-key-${driver}`} className="text-xs font-medium text-foreground">
          {isClaude && draft.claudeAuthHeader === "ANTHROPIC_AUTH_TOKEN"
            ? gt("Auth token")
            : gt("API key")}
        </label>
        <SecretSourceInput
          id={`custom-api-key-${driver}`}
          size="sm"
          font="mono"
          disabled={disabled}
          value={draft.apiKey}
          sources={secretSources}
          environmentId={environmentId}
          placeholder={isCodex ? "sk-..." : "sk-..."}
          aria-label={
            isClaude && draft.claudeAuthHeader === "ANTHROPIC_AUTH_TOKEN"
              ? gt("Auth token")
              : gt("API key")
          }
          onChange={(event) =>
            onChange({
              ...draft,
              apiKey: event.target.value,
              apiKeyValid: true,
            })
          }
          onSecretChange={(secret) =>
            onChange({
              ...draft,
              apiKey: secret ?? "",
              apiKeyValid: true,
            })
          }
          onValidityChange={(valid) => onChange({ ...draft, apiKeyValid: valid })}
        />
        {showErrors && missingApiKey ? (
          <p className="text-2xs text-destructive">{gt("API key is required.")}</p>
        ) : null}
      </div>

      {isClaude ? (
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <label
              htmlFor="custom-claude-auth-header"
              className="text-xs font-medium text-foreground"
            >
              <T>Credential variable</T>
            </label>
            <Select
              value={draft.claudeAuthHeader}
              disabled={disabled}
              onValueChange={(nextValue) => {
                if (nextValue === "ANTHROPIC_AUTH_TOKEN" || nextValue === "ANTHROPIC_API_KEY") {
                  onChange({ ...draft, claudeAuthHeader: nextValue });
                }
              }}
            >
              <SelectTrigger id="custom-claude-auth-header" size="sm">
                <SelectValue>
                  {draft.claudeAuthHeader === "ANTHROPIC_AUTH_TOKEN"
                    ? gt("ANTHROPIC_AUTH_TOKEN (Bearer, relays)")
                    : gt("ANTHROPIC_API_KEY (x-api-key)")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start" alignItemWithTrigger={false}>
                <SelectItem value="ANTHROPIC_AUTH_TOKEN">
                  {gt("ANTHROPIC_AUTH_TOKEN (Bearer, relays)")}
                </SelectItem>
                <SelectItem value="ANTHROPIC_API_KEY">
                  {gt("ANTHROPIC_API_KEY (x-api-key)")}
                </SelectItem>
              </SelectPopup>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <label
              htmlFor="custom-claude-default-model"
              className="text-xs font-medium text-foreground"
            >
              <T>Default model (optional)</T>
            </label>
            <Input
              id="custom-claude-default-model"
              size="sm"
              font="mono"
              disabled={disabled}
              spellCheck={false}
              autoComplete="off"
              placeholder={gt("Auto-discovered from /v1/models")}
              value={draft.defaultModel}
              onChange={(event) => onChange({ ...draft, defaultModel: event.target.value })}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
