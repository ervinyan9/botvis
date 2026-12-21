import * as NodeAssert from "node:assert/strict";

import { describe, it } from "vite-plus/test";

import {
  codexAppServerArgs,
  codexCustomEndpointLaunchArgs,
  codexExecLaunchArgs,
  codexMcpListLaunchArgs,
  normalizeCodexApiBaseUrl,
} from "./codexLaunchArgs.ts";

describe("codexAppServerArgs", () => {
  it.each([
    {
      name: "preserves escaped TOML quotes in config values",
      launchArgs: String.raw`--config model=\"gpt-6.1-sol\" --strict-config`,
      expected: ["--config", 'model="gpt-6.1-sol"', "--strict-config"],
    },
    {
      name: "lets launch args override the unload delay",
      launchArgs: "-c thread_unload_delay_secs=1800",
      expected: ["-c", "thread_unload_delay_secs=1800"],
    },
  ])("asks Codex to unload unsubscribed threads immediately and $name", (row) => {
    NodeAssert.deepStrictEqual(codexAppServerArgs(row.launchArgs), [
      "app-server",
      "-c",
      "thread_unload_delay_secs=0",
      ...row.expected,
    ]);
  });
});

describe("codexExecLaunchArgs", () => {
  it("keeps shared codex flags and omits app-server-only flags", () => {
    NodeAssert.deepStrictEqual(
      codexExecLaunchArgs('--strict-config --enable foo --listen off --config model="gpt 5"'),
      ["--strict-config", "--enable", "foo", "--config", "model=gpt 5"],
    );
  });

  it("keeps user hooks, apps, and plugins off during text generation", () => {
    const launchArgs =
      "--enable hooks --enable=hooks --enable codex_hooks --enable=codex_hooks --enable apps --enable=apps --enable connectors --enable=connectors --enable plugins --enable=plugins --enable foo --disable hooks";
    NodeAssert.deepStrictEqual(codexExecLaunchArgs(launchArgs), [
      "--enable",
      "foo",
      "--disable",
      "hooks",
    ]);
    NodeAssert.deepStrictEqual(codexMcpListLaunchArgs(launchArgs), [
      "--enable",
      "hooks",
      "--enable=hooks",
      "--enable",
      "codex_hooks",
      "--enable=codex_hooks",
      "--enable",
      "foo",
      "--disable",
      "hooks",
    ]);
  });

  it("does not pair value-taking flags with adjacent flags", () => {
    NodeAssert.deepStrictEqual(codexExecLaunchArgs("--config --strict-config --enable --disable"), [
      "--strict-config",
    ]);
  });
});

describe.each(["", "="])("codex exec and mcp list launch args with -p%swork", (separator) => {
  const launchArgs = `--strict-config --oss --local-provider ollama --profile local -p${separator}work -c${separator}model_provider=ollama --listen off --enable foo`;

  it("keeps the local model provider flags for codex exec", () => {
    NodeAssert.deepStrictEqual(codexExecLaunchArgs(launchArgs), [
      "--strict-config",
      "--oss",
      "--local-provider",
      "ollama",
      "--profile",
      "local",
      "-p=work",
      "-c=model_provider=ollama",
      "--enable",
      "foo",
    ]);
  });

  it("keeps the selected profile and drops exec-only flags for codex mcp list", () => {
    NodeAssert.deepStrictEqual(codexMcpListLaunchArgs(launchArgs), [
      "--profile",
      "local",
      "-p=work",
      "-c=model_provider=ollama",
      "--enable",
      "foo",
    ]);
  });
});

describe("codexCustomEndpointLaunchArgs", () => {
  it("normalizes http(s) URLs and ignores empty or invalid values", () => {
    NodeAssert.strictEqual(
      normalizeCodexApiBaseUrl("  http://127.0.0.1:57331/v1/// "),
      "http://127.0.0.1:57331/v1",
    );
    NodeAssert.strictEqual(normalizeCodexApiBaseUrl(""), undefined);
    NodeAssert.strictEqual(normalizeCodexApiBaseUrl("ftp://example.com"), undefined);
    NodeAssert.strictEqual(codexCustomEndpointLaunchArgs("", "--strict-config"), "--strict-config");
  });

  it("prepends inline custom provider overrides before user launch args for both app-server and exec", () => {
    const combined = codexCustomEndpointLaunchArgs(
      "http://127.0.0.1:57331/v1/",
      "-c model_providers.botvis_custom.supports_websockets=true",
    );
    NodeAssert.deepStrictEqual(codexAppServerArgs(combined), [
      "app-server",
      "-c",
      "thread_unload_delay_secs=0",
      "-c",
      'model_provider="botvis_custom"',
      "-c",
      'model_providers.botvis_custom.name="Custom API"',
      "-c",
      'model_providers.botvis_custom.base_url="http://127.0.0.1:57331/v1"',
      "-c",
      'model_providers.botvis_custom.wire_api="responses"',
      "-c",
      'model_providers.botvis_custom.env_key="OPENAI_API_KEY"',
      "-c",
      "model_providers.botvis_custom.requires_openai_auth=false",
      "-c",
      "model_providers.botvis_custom.supports_websockets=true",
    ]);
    NodeAssert.deepStrictEqual(codexExecLaunchArgs(combined), [
      "-c",
      'model_provider="botvis_custom"',
      "-c",
      'model_providers.botvis_custom.name="Custom API"',
      "-c",
      'model_providers.botvis_custom.base_url="http://127.0.0.1:57331/v1"',
      "-c",
      'model_providers.botvis_custom.wire_api="responses"',
      "-c",
      'model_providers.botvis_custom.env_key="OPENAI_API_KEY"',
      "-c",
      "model_providers.botvis_custom.requires_openai_auth=false",
      "-c",
      "model_providers.botvis_custom.supports_websockets=true",
    ]);
  });
});
