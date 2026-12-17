import * as Schema from "effect/Schema";
import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const CodexAccountImportFileInput = Schema.Struct({
  name: Schema.optionalKey(TrimmedNonEmptyString),
  content: Schema.String,
});
export type CodexAccountImportFileInput = typeof CodexAccountImportFileInput.Type;

export const CodexAccountImportEntryInput = Schema.Struct({
  sourceName: Schema.optionalKey(TrimmedNonEmptyString),
  email: Schema.optionalKey(TrimmedNonEmptyString),
  accountId: Schema.optionalKey(TrimmedNonEmptyString),
  planType: Schema.optionalKey(TrimmedNonEmptyString),
  accessToken: Schema.String,
  refreshToken: Schema.optionalKey(Schema.String),
  idToken: Schema.optionalKey(Schema.String),
  clientId: Schema.optionalKey(TrimmedNonEmptyString),
  issuer: Schema.optionalKey(TrimmedNonEmptyString),
  lastRefresh: Schema.optionalKey(TrimmedNonEmptyString),
  expiresAtMs: Schema.optionalKey(Schema.Number),
});
export type CodexAccountImportEntryInput = typeof CodexAccountImportEntryInput.Type;

export const ProviderImportCodexAccountsInput = Schema.Struct({
  accounts: Schema.optionalKey(Schema.Array(CodexAccountImportEntryInput)),
  files: Schema.optionalKey(Schema.Array(CodexAccountImportFileInput)),
  targetInstanceId: Schema.optionalKey(ProviderInstanceId),
});
export type ProviderImportCodexAccountsInput = typeof ProviderImportCodexAccountsInput.Type;

export const CodexAccountImportItemStatus = Schema.Literals(["created", "updated", "failed"]);
export type CodexAccountImportItemStatus = typeof CodexAccountImportItemStatus.Type;

export const CodexAccountImportItemResult = Schema.Struct({
  status: CodexAccountImportItemStatus,
  sourceName: Schema.optionalKey(TrimmedNonEmptyString),
  email: Schema.optionalKey(TrimmedNonEmptyString),
  accountId: Schema.optionalKey(TrimmedNonEmptyString),
  planType: Schema.optionalKey(TrimmedNonEmptyString),
  instanceId: Schema.optionalKey(ProviderInstanceId),
  displayName: Schema.optionalKey(TrimmedNonEmptyString),
  homePath: Schema.optionalKey(TrimmedNonEmptyString),
  error: Schema.optionalKey(TrimmedNonEmptyString),
});
export type CodexAccountImportItemResult = typeof CodexAccountImportItemResult.Type;

export const ProviderImportCodexAccountsResult = Schema.Struct({
  total: NonNegativeInt,
  created: NonNegativeInt,
  updated: NonNegativeInt,
  failed: NonNegativeInt,
  items: Schema.Array(CodexAccountImportItemResult),
});
export type ProviderImportCodexAccountsResult = typeof ProviderImportCodexAccountsResult.Type;
