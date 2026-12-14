import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  buildCodexJsonImportPreview,
  collectExistingCodexSummaries,
  defaultSelectedPreviewRowIds,
  toCodexImportEntryInput,
} from "./CodexJsonImportSection.logic";

function makeJwt(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: "RS256", typ: "JWT" }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  const body = btoa(JSON.stringify(payload))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return `${header}.${body}.sig`;
}

const NOW_MS = Date.UTC(2026, 11, 14, 0, 0, 0);
const FUTURE_EXP_SEC = Math.floor((NOW_MS + 3_600_000) / 1000);

describe("CodexJsonImportSection.logic", () => {
  it("matches existing Codex instances, flags batch duplicates, and defaults selection cleanly", () => {
    const existing = collectExistingCodexSummaries({
      providerInstances: {
        [ProviderInstanceId.make("codex_existing")]: {
          driver: ProviderDriverKind.make("codex"),
          displayName: "Codex - existing@example.com",
          enabled: true,
        },
      },
    });

    const tokenExisting = makeJwt({ exp: FUTURE_EXP_SEC });
    const tokenNew = makeJwt({ exp: FUTURE_EXP_SEC });

    const preview = buildCodexJsonImportPreview({
      files: [
        {
          name: "accounts.json",
          content: JSON.stringify({
            accounts: [
              {
                credentials: {
                  email: "existing@example.com",
                  chatgpt_account_id: "acct-1",
                  plan_type: "team",
                  access_token: tokenExisting,
                  refresh_token: "rt-1",
                },
              },
              {
                credentials: {
                  email: "new@example.com",
                  chatgpt_account_id: "acct-2",
                  plan_type: "plus",
                  access_token: tokenNew,
                },
              },
              {
                credentials: {
                  email: "new@example.com",
                  chatgpt_account_id: "acct-2",
                  access_token: tokenNew,
                },
              },
              {
                credentials: {
                  email: "broken@example.com",
                },
              },
            ],
          }),
        },
      ],
      pastedText: "",
      existingCodexProviders: existing,
      nowMs: NOW_MS,
    });

    expect(preview).toHaveLength(4);
    expect(preview[0]).toMatchObject({
      kind: "valid",
      existingMatch: { instanceId: "codex_existing", email: "existing@example.com" },
      duplicateInBatch: false,
    });
    expect(preview[1]).toMatchObject({
      kind: "valid",
      duplicateInBatch: false,
    });
    expect(preview[2]).toMatchObject({
      kind: "valid",
      duplicateInBatch: true,
    });
    expect(preview[3]).toMatchObject({
      kind: "invalid",
      code: "missing_access_token",
    });

    const defaults = defaultSelectedPreviewRowIds(preview);
    expect([...defaults]).toEqual(["row-0", "row-1"]);

    const entry = preview[0]?.kind === "valid" ? toCodexImportEntryInput(preview[0].account) : null;
    expect(entry).toMatchObject({
      email: "existing@example.com",
      accountId: "acct-1",
      planType: "team",
      accessToken: tokenExisting,
      refreshToken: "rt-1",
    });
  });
});
