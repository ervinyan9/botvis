import type { SecretMetadata } from "@botvis/contracts";

export type SecretExpirationUiStatus = "never" | "active" | "expiring_soon" | "expired";
export type SecretValueFilter = "all" | "set" | "missing" | "expired" | "expiring_soon";

export const MS_PER_DAY = 24 * 60 * 60 * 1000;
const EXPIRING_SOON_DAYS = 7;

export function describeSecretExpiration(
  expiresAt: string | null | undefined,
  nowMs: number,
): {
  readonly status: SecretExpirationUiStatus;
  readonly dateLabel: string | null;
  readonly daysRemaining: number | null;
} {
  if (!expiresAt) {
    return { status: "never", dateLabel: null, daysRemaining: null };
  }
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) {
    return { status: "never", dateLabel: null, daysRemaining: null };
  }
  const dateLabel = expiresAt.slice(0, 10);
  const diffMs = ms - nowMs;
  if (diffMs <= 0) {
    return { status: "expired", dateLabel, daysRemaining: 0 };
  }
  const daysRemaining = Math.ceil(diffMs / MS_PER_DAY);
  return {
    status: daysRemaining <= EXPIRING_SOON_DAYS ? "expiring_soon" : "active",
    dateLabel,
    daysRemaining,
  };
}

export interface VaultSecretFilterCriteria {
  readonly secrets: ReadonlyArray<SecretMetadata>;
  readonly query: string;
  readonly valueFilter: SecretValueFilter;
  readonly nowMs: number;
  readonly botNameById?: ReadonlyMap<string, string> | undefined;
  readonly projectNameById?: ReadonlyMap<string, string> | undefined;
}

function matchesValueFilter(
  secret: SecretMetadata,
  valueFilter: SecretValueFilter,
  nowMs: number,
): boolean {
  switch (valueFilter) {
    case "missing":
      return secret.hasValue === false;
    case "set":
      return secret.hasValue !== false;
    case "expired":
      return describeSecretExpiration(secret.expiresAt, nowMs).status === "expired";
    case "expiring_soon":
      return describeSecretExpiration(secret.expiresAt, nowMs).status === "expiring_soon";
    case "all":
      return true;
  }
}

function buildSecretSearchHaystack(
  secret: SecretMetadata,
  botNameById: ReadonlyMap<string, string> | undefined,
  projectNameById: ReadonlyMap<string, string> | undefined,
): string {
  const parts: string[] = [secret.label, secret.key, secret.secretRef, secret.kind, secret.scope];
  if (secret.botId) {
    parts.push(secret.botId);
    const botName = botNameById?.get(secret.botId);
    if (botName) parts.push(botName);
  }
  for (const botId of secret.allowedBotIds) {
    parts.push(botId);
    const botName = botNameById?.get(botId);
    if (botName) parts.push(botName);
  }
  for (const skillId of secret.allowedSkillIds) {
    parts.push(skillId);
  }
  if (secret.projectId) {
    parts.push(secret.projectId);
    const projectName = projectNameById?.get(secret.projectId);
    if (projectName) parts.push(projectName);
  }
  return parts.join("\n").toLowerCase();
}

export function filterVaultSecrets({
  secrets,
  query,
  valueFilter,
  nowMs,
  botNameById,
  projectNameById,
}: VaultSecretFilterCriteria): SecretMetadata[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .filter((token) => token.length > 0);

  return secrets.filter((secret) => {
    if (!matchesValueFilter(secret, valueFilter, nowMs)) {
      return false;
    }
    if (tokens.length === 0) {
      return true;
    }
    const haystack = buildSecretSearchHaystack(secret, botNameById, projectNameById);
    return tokens.every((token) => haystack.includes(token));
  });
}
