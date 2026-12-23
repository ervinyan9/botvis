// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import type {
  BotTemplate,
  BotTemplateDependency,
  BotTemplateDependencyCheckItem,
  BotTemplateDependencyCheckResult,
  BotTemplateDependencyInstallMethod,
  BotTemplateDependencyInstallResult,
} from "@botvis/contracts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const SAFE_PACKAGE_NAME_RE = /^[a-zA-Z0-9._/@-]+$/;
const SAFE_BINARY_NAME_RE = /^[a-zA-Z0-9._-]+$/;

export const CN_NPM_MIRROR = "https://registry.npmmirror.com";
export const CN_PYPI_MIRROR = "https://pypi.tuna.tsinghua.edu.cn/simple";
export const CN_HOMEBREW_API_DOMAIN = "https://mirrors.tuna.tsinghua.edu.cn/homebrew-bottles/api";
export const CN_HOMEBREW_BOTTLE_DOMAIN = "https://mirrors.tuna.tsinghua.edu.cn/homebrew-bottles";

export interface CommandExecResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly code?: number | string | null;
}

export type CommandExecutor = (
  command: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly timeoutMs?: number | undefined;
    readonly env?: NodeJS.ProcessEnv | undefined;
  },
) => Promise<CommandExecResult>;

export interface DependencyCheckOptions {
  readonly exec?: CommandExecutor | undefined;
  readonly mirrorRegion?: "cn" | "global" | "auto" | undefined;
  readonly runtimesDir?: string | undefined;
}

export function detectMirrorRegion(
  override?: "cn" | "global" | "auto",
  env: NodeJS.ProcessEnv = process.env,
): "cn" | "global" {
  const explicit = (override && override !== "auto" ? override : env.BOTVIS_MIRROR_REGION)
    ?.trim()
    .toLowerCase();
  if (explicit === "cn" || explicit === "china") return "cn";
  if (explicit === "global" || explicit === "intl") return "global";

  const localeStr = `${env.LC_ALL ?? ""} ${env.LANG ?? ""} ${env.LC_CTYPE ?? ""}`.toLowerCase();
  if (localeStr.includes("zh_cn") || localeStr.includes("zh-hans")) return "cn";

  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (
      tz === "Asia/Shanghai" ||
      tz === "Asia/Chongqing" ||
      tz === "Asia/Urumqi" ||
      tz === "Asia/Harbin"
    ) {
      return "cn";
    }
  } catch {
    // Ignore timezone probe errors
  }
  return "global";
}

export function resolveDefaultRuntimesDir(runtimesDir?: string): string {
  if (runtimesDir?.trim()) return NodePath.resolve(runtimesDir.trim());
  const base = process.env.BOTVIS_DATA_DIR?.trim() || NodePath.join(NodeOS.homedir(), ".botvis");
  return NodePath.join(NodePath.resolve(base), "runtimes");
}

function buildAugmentedEnv(options?: {
  readonly mirrorRegion?: "cn" | "global";
  readonly runtimesDir?: string;
}): NodeJS.ProcessEnv {
  const runtimesDir = resolveDefaultRuntimesDir(options?.runtimesDir);
  const isolatedBinDirs = [
    NodePath.join(runtimesDir, "bin"),
    NodePath.join(runtimesDir, "npm", "bin"),
    NodePath.join(runtimesDir, "npm", "node_modules", ".bin"),
    NodePath.join(runtimesDir, "python", "bin"),
  ];
  const existingPath = process.env.PATH ?? "";
  const extraDirs = [
    ...isolatedBinDirs,
    "/opt/homebrew/bin",
    "/usr/local/bin",
    `${process.env.HOME ?? ""}/.local/bin`,
  ];
  const merged = [...extraDirs, ...existingPath.split(NodePath.delimiter).filter(Boolean)];
  const deduped = [...new Set(merged)];
  const mirrorRegion = options?.mirrorRegion ?? detectMirrorRegion();

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: deduped.join(NodePath.delimiter),
    HOMEBREW_NO_AUTO_UPDATE: "1",
    HOMEBREW_NO_ENV_HINTS: "1",
    UV_TOOL_DIR: NodePath.join(runtimesDir, "uv", "tools"),
    UV_TOOL_BIN_DIR: NodePath.join(runtimesDir, "bin"),
    PYTHONPATH: [NodePath.join(runtimesDir, "python"), process.env.PYTHONPATH ?? ""]
      .filter(Boolean)
      .join(NodePath.delimiter),
  };

  if (mirrorRegion === "cn") {
    env.UV_INDEX_URL = CN_PYPI_MIRROR;
    env.PIP_INDEX_URL = CN_PYPI_MIRROR;
    env.NPM_CONFIG_REGISTRY = CN_NPM_MIRROR;
    env.HOMEBREW_API_DOMAIN = CN_HOMEBREW_API_DOMAIN;
    env.HOMEBREW_BOTTLE_DOMAIN = CN_HOMEBREW_BOTTLE_DOMAIN;
  }

  return env;
}

export const defaultCommandExecutor: CommandExecutor = async (command, args, options) => {
  try {
    const result = await execFileAsync(command, [...args], {
      env: options?.env ?? buildAugmentedEnv(),
      timeout: options?.timeoutMs ?? 15_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return {
      ok: true,
      stdout: String(result.stdout ?? ""),
      stderr: String(result.stderr ?? ""),
      code: 0,
    };
  } catch (err) {
    const e = err as {
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      code?: number | string;
      message?: string;
    };
    return {
      ok: false,
      stdout: String(e.stdout ?? ""),
      stderr: String(e.stderr ?? e.message ?? ""),
      code: e.code ?? 1,
    };
  }
};

export function extractVersionString(output: string): string | null {
  const firstLine = output
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;
  const semverMatch = firstLine.match(/\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][a-zA-Z0-9.]+)?)\b/u);
  if (semverMatch?.[1]) return semverMatch[1];
  const dateVersionMatch = firstLine.match(/\b(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)\b/u);
  if (dateVersionMatch?.[1]) return dateVersionMatch[1];
  return firstLine.slice(0, 48);
}

async function resolveBinaryPath(
  binary: string,
  exec: CommandExecutor,
  env?: NodeJS.ProcessEnv,
): Promise<string | null> {
  if (!SAFE_BINARY_NAME_RE.test(binary)) return null;
  const locator = NodePath.sep === "\\" ? "where" : "which";
  const res = await exec(locator, [binary], { timeoutMs: 5_000, env });
  if (!res.ok) return null;
  const firstLine = res.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine ?? null;
}

async function detectPackageManagerAvailability(
  exec: CommandExecutor,
  env?: NodeJS.ProcessEnv,
): Promise<Record<BotTemplateDependencyInstallMethod, boolean>> {
  const [uvPath, brewPath, pipPath, npmPath] = await Promise.all([
    resolveBinaryPath("uv", exec, env),
    resolveBinaryPath("brew", exec, env),
    resolveBinaryPath("pip3", exec, env),
    resolveBinaryPath("npm", exec, env),
  ]);
  return {
    uv: Boolean(uvPath),
    brew: Boolean(brewPath),
    pip: Boolean(pipPath),
    npm: Boolean(npmPath),
    manual: false,
  };
}

function resolveEffectiveInstallMethod(
  dep: BotTemplateDependency,
  availableManagers: Record<BotTemplateDependencyInstallMethod, boolean>,
): BotTemplateDependencyInstallMethod {
  const declared = dep.installMethod ?? "manual";
  // B5: Prefer isolated `uv` over raw pip or host-global brew for python packages / python CLIs when available
  if (dep.kind === "python_package") {
    if (availableManagers.uv) return "uv";
    if (availableManagers.pip) return "pip";
  }
  if (declared === "uv" && !availableManagers.uv && availableManagers.pip) {
    return "pip";
  }
  return declared;
}

export function buildInstallCommand(
  dep: BotTemplateDependency,
  options?: {
    readonly mirrorRegion?: "cn" | "global";
    readonly runtimesDir?: string;
    readonly effectiveMethod?: BotTemplateDependencyInstallMethod;
  },
): {
  readonly cmd: string;
  readonly args: ReadonlyArray<string>;
  readonly preview: string;
  readonly mirrorApplied: string | null;
  readonly isolatedRuntimePath: string | null;
} | null {
  const method = options?.effectiveMethod ?? dep.installMethod ?? "manual";
  const pkg = dep.installPackage?.trim();
  if (!pkg || !SAFE_PACKAGE_NAME_RE.test(pkg)) return null;

  const mirrorRegion = options?.mirrorRegion ?? detectMirrorRegion();
  const runtimesDir = resolveDefaultRuntimesDir(options?.runtimesDir);

  if (method === "uv") {
    const isolatedPath = NodePath.join(runtimesDir, "uv");
    const args =
      dep.kind === "python_package"
        ? [
            "pip",
            "install",
            "--target",
            NodePath.join(runtimesDir, "python"),
            ...(mirrorRegion === "cn" ? ["--index-url", CN_PYPI_MIRROR] : []),
            pkg,
          ]
        : [
            "tool",
            "install",
            ...(mirrorRegion === "cn" ? ["--index-url", CN_PYPI_MIRROR] : []),
            pkg,
          ];
    return {
      cmd: "uv",
      args,
      preview: `uv ${args.join(" ")}`,
      mirrorApplied: mirrorRegion === "cn" ? CN_PYPI_MIRROR : null,
      isolatedRuntimePath: isolatedPath,
    };
  }

  if (method === "pip") {
    const isolatedPyDir = NodePath.join(runtimesDir, "python");
    const args = [
      "install",
      "--upgrade",
      ...(dep.isolatedRuntime !== false ? ["--target", isolatedPyDir] : ["--user"]),
      ...(mirrorRegion === "cn" ? ["-i", CN_PYPI_MIRROR] : []),
      pkg,
    ];
    return {
      cmd: "pip3",
      args,
      preview: `pip3 ${args.join(" ")}`,
      mirrorApplied: mirrorRegion === "cn" ? CN_PYPI_MIRROR : null,
      isolatedRuntimePath: dep.isolatedRuntime !== false ? isolatedPyDir : null,
    };
  }

  if (method === "npm") {
    const isolatedNpmDir = NodePath.join(runtimesDir, "npm");
    const args = [
      "install",
      ...(dep.isolatedRuntime !== false ? ["--prefix", isolatedNpmDir] : ["-g"]),
      ...(mirrorRegion === "cn" ? [`--registry=${CN_NPM_MIRROR}`] : []),
      pkg,
    ];
    return {
      cmd: "npm",
      args,
      preview: `npm ${args.join(" ")}`,
      mirrorApplied: mirrorRegion === "cn" ? CN_NPM_MIRROR : null,
      isolatedRuntimePath: dep.isolatedRuntime !== false ? isolatedNpmDir : null,
    };
  }

  if (method === "brew") {
    return {
      cmd: "brew",
      args: ["install", pkg],
      preview: `brew install ${pkg}`,
      mirrorApplied: mirrorRegion === "cn" ? CN_HOMEBREW_BOTTLE_DOMAIN : null,
      isolatedRuntimePath: null,
    };
  }

  return null;
}

async function checkSingleDependency(
  dep: BotTemplateDependency,
  availableManagers: Record<BotTemplateDependencyInstallMethod, boolean>,
  exec: CommandExecutor,
  mirrorRegion: "cn" | "global",
  runtimesDir: string,
  env: NodeJS.ProcessEnv,
): Promise<BotTemplateDependencyCheckItem> {
  const checkedAt = new Date().toISOString();
  const effectiveMethod = resolveEffectiveInstallMethod(dep, availableManagers);
  const hasValidPkg = Boolean(dep.installPackage && SAFE_PACKAGE_NAME_RE.test(dep.installPackage));
  const installable =
    effectiveMethod !== "manual" && hasValidPkg && availableManagers[effectiveMethod];
  const installSpec = buildInstallCommand(dep, { mirrorRegion, runtimesDir, effectiveMethod });
  const commandPreview = installSpec?.preview ?? dep.installCommandPreview ?? null;
  const mirrorApplied = installSpec?.mirrorApplied ?? null;
  const isolatedRuntimePath = installSpec?.isolatedRuntimePath ?? null;

  if (dep.kind === "binary") {
    const binary = dep.checkBinary?.trim();
    if (!binary || !SAFE_BINARY_NAME_RE.test(binary)) {
      return {
        dependencyId: dep.id,
        name: dep.name,
        kind: dep.kind,
        required: dep.required,
        description: dep.description,
        status: "error",
        detectedVersion: null,
        detectedPath: null,
        installable: false,
        installMethod: effectiveMethod,
        installCommandPreview: commandPreview,
        docsUrl: dep.docsUrl ?? null,
        message: "Invalid dependency binary declaration",
        mirrorApplied,
        isolatedRuntimePath,
        checkedAt,
      };
    }

    const detectedPath = await resolveBinaryPath(binary, exec, env);
    if (!detectedPath) {
      return {
        dependencyId: dep.id,
        name: dep.name,
        kind: dep.kind,
        required: dep.required,
        description: dep.description,
        status: "missing",
        detectedVersion: null,
        detectedPath: null,
        installable,
        installMethod: effectiveMethod,
        installCommandPreview: commandPreview,
        docsUrl: dep.docsUrl ?? null,
        message: installable
          ? `未检测到 ${binary}，支持在线一键安装${mirrorApplied ? "（已启用国内镜像加速）" : ""}`
          : `未检测到 ${binary}，请先安装对应包管理器或手动安装`,
        mirrorApplied,
        isolatedRuntimePath,
        checkedAt,
      };
    }

    const versionArgs = dep.checkArgs && dep.checkArgs.length > 0 ? dep.checkArgs : ["--version"];
    const versionRes = await exec(binary, versionArgs, { timeoutMs: 8_000, env });
    const detectedVersion = extractVersionString(
      versionRes.stdout.trim() || versionRes.stderr.trim(),
    );

    return {
      dependencyId: dep.id,
      name: dep.name,
      kind: dep.kind,
      required: dep.required,
      description: dep.description,
      status: "installed",
      detectedVersion,
      detectedPath,
      installable,
      installMethod: effectiveMethod,
      installCommandPreview: commandPreview,
      docsUrl: dep.docsUrl ?? null,
      message: null,
      mirrorApplied,
      isolatedRuntimePath,
      checkedAt,
    };
  }

  if (dep.kind === "python_package") {
    const pkg = dep.installPackage?.trim() ?? "";
    if (!pkg || !SAFE_PACKAGE_NAME_RE.test(pkg)) {
      return {
        dependencyId: dep.id,
        name: dep.name,
        kind: dep.kind,
        required: dep.required,
        description: dep.description,
        status: "error",
        detectedVersion: null,
        detectedPath: null,
        installable: false,
        installMethod: effectiveMethod,
        installCommandPreview: commandPreview,
        docsUrl: dep.docsUrl ?? null,
        message: "Invalid python package declaration",
        mirrorApplied,
        isolatedRuntimePath,
        checkedAt,
      };
    }
    const res = await exec("python3", ["-m", "pip", "show", pkg], { timeoutMs: 10_000, env });
    if (res.ok) {
      const versionLine = res.stdout
        .split(/\r?\n/u)
        .find((line) => line.toLowerCase().startsWith("version:"));
      return {
        dependencyId: dep.id,
        name: dep.name,
        kind: dep.kind,
        required: dep.required,
        description: dep.description,
        status: "installed",
        detectedVersion: versionLine ? (versionLine.split(":")[1]?.trim() ?? null) : null,
        detectedPath: isolatedRuntimePath,
        installable,
        installMethod: effectiveMethod,
        installCommandPreview: commandPreview,
        docsUrl: dep.docsUrl ?? null,
        message: null,
        mirrorApplied,
        isolatedRuntimePath,
        checkedAt,
      };
    }
    return {
      dependencyId: dep.id,
      name: dep.name,
      kind: dep.kind,
      required: dep.required,
      description: dep.description,
      status: "missing",
      detectedVersion: null,
      detectedPath: null,
      installable,
      installMethod: effectiveMethod,
      installCommandPreview: commandPreview,
      docsUrl: dep.docsUrl ?? null,
      message: `未检测到 Python 包 ${pkg}`,
      mirrorApplied,
      isolatedRuntimePath,
      checkedAt,
    };
  }

  // npm_package (check isolated runtime prefix first, then global)
  const pkg = dep.installPackage?.trim() ?? "";
  let res: CommandExecResult = { ok: false, stdout: "", stderr: "Invalid package" };
  let detectedPath: string | null = null;
  if (pkg && SAFE_PACKAGE_NAME_RE.test(pkg)) {
    const isolatedPrefix = NodePath.join(runtimesDir, "npm");
    if (NodeFS.existsSync(NodePath.join(isolatedPrefix, "node_modules", pkg))) {
      res = { ok: true, stdout: pkg, stderr: "" };
      detectedPath = NodePath.join(isolatedPrefix, "node_modules", pkg);
    } else {
      res = await exec("npm", ["list", "-g", pkg, "--depth=0"], { timeoutMs: 10_000, env });
    }
  }
  return {
    dependencyId: dep.id,
    name: dep.name,
    kind: dep.kind,
    required: dep.required,
    description: dep.description,
    status: res.ok ? "installed" : "missing",
    detectedVersion: res.ok ? extractVersionString(res.stdout) : null,
    detectedPath,
    installable,
    installMethod: effectiveMethod,
    installCommandPreview: commandPreview,
    docsUrl: dep.docsUrl ?? null,
    message: res.ok ? null : `未检测到 npm 包 ${pkg}`,
    mirrorApplied,
    isolatedRuntimePath,
    checkedAt,
  };
}

export async function checkTemplateDependencies(
  template: Pick<BotTemplate, "id" | "dependencies">,
  options?: DependencyCheckOptions,
): Promise<BotTemplateDependencyCheckResult> {
  const exec = options?.exec ?? defaultCommandExecutor;
  const mirrorRegion = detectMirrorRegion(options?.mirrorRegion);
  const runtimesDir = resolveDefaultRuntimesDir(options?.runtimesDir);
  const env = buildAugmentedEnv({ mirrorRegion, runtimesDir });
  const deps = template.dependencies ?? [];
  const checkedAt = new Date().toISOString();
  if (deps.length === 0) {
    return {
      templateId: template.id,
      allRequiredSatisfied: true,
      mirrorRegion,
      checkedAt,
      items: [],
    };
  }
  const availableManagers = await detectPackageManagerAvailability(exec, env);
  const items = await Promise.all(
    deps.map((dep) =>
      checkSingleDependency(dep, availableManagers, exec, mirrorRegion, runtimesDir, env),
    ),
  );
  const allRequiredSatisfied = items.every((item) => !item.required || item.status === "installed");
  return {
    templateId: template.id,
    allRequiredSatisfied,
    mirrorRegion,
    checkedAt,
    items,
  };
}

export async function installTemplateDependency(
  template: Pick<BotTemplate, "id" | "dependencies">,
  dependencyId: string,
  options?: DependencyCheckOptions,
): Promise<BotTemplateDependencyInstallResult> {
  const exec = options?.exec ?? defaultCommandExecutor;
  const mirrorRegion = detectMirrorRegion(options?.mirrorRegion);
  const runtimesDir = resolveDefaultRuntimesDir(options?.runtimesDir);
  const env = buildAugmentedEnv({ mirrorRegion, runtimesDir });
  const checkedAt = new Date().toISOString();
  const dep = (template.dependencies ?? []).find((item) => item.id === dependencyId);
  if (!dep) {
    return {
      templateId: template.id,
      dependencyId,
      ok: false,
      status: "error",
      detectedVersion: null,
      detectedPath: null,
      command: null,
      mirrorApplied: null,
      isolatedRuntimePath: null,
      logs: "",
      error: `Dependency '${dependencyId}' is not declared on template '${template.id}'`,
      checkedAt,
    };
  }

  const availableManagers = await detectPackageManagerAvailability(exec, env);
  const effectiveMethod = resolveEffectiveInstallMethod(dep, availableManagers);
  const spec = buildInstallCommand(dep, { mirrorRegion, runtimesDir, effectiveMethod });
  if (!spec) {
    return {
      templateId: template.id,
      dependencyId,
      ok: false,
      status: "missing",
      detectedVersion: null,
      detectedPath: null,
      command: dep.installCommandPreview ?? null,
      mirrorApplied: null,
      isolatedRuntimePath: null,
      logs: "",
      error: "该依赖不支持自动在线安装，请参考官方文档手动安装。",
      checkedAt,
    };
  }

  if (spec.isolatedRuntimePath) {
    try {
      NodeFS.mkdirSync(spec.isolatedRuntimePath, { recursive: true });
    } catch {
      // Ignore if test runs with virtual path
    }
  }

  const managerPath = await resolveBinaryPath(spec.cmd, exec, env);
  if (!managerPath) {
    return {
      templateId: template.id,
      dependencyId,
      ok: false,
      status: "missing",
      detectedVersion: null,
      detectedPath: null,
      command: spec.preview,
      mirrorApplied: spec.mirrorApplied,
      isolatedRuntimePath: spec.isolatedRuntimePath,
      logs: "",
      error: `本机未找到包管理器 '${spec.cmd}'，无法自动执行 ${spec.preview}。`,
      checkedAt,
    };
  }

  const installRes = await exec(spec.cmd, spec.args, { timeoutMs: 180_000, env });
  const combinedLogs = [installRes.stdout.trim(), installRes.stderr.trim()]
    .filter(Boolean)
    .join("\n")
    .slice(-8_000);

  const recheck = await checkSingleDependency(
    dep,
    availableManagers,
    exec,
    mirrorRegion,
    runtimesDir,
    env,
  );

  return {
    templateId: template.id,
    dependencyId,
    ok: installRes.ok && recheck.status === "installed",
    status: recheck.status,
    detectedVersion: recheck.detectedVersion,
    detectedPath: recheck.detectedPath,
    command: spec.preview,
    mirrorApplied: spec.mirrorApplied,
    isolatedRuntimePath: spec.isolatedRuntimePath,
    logs: combinedLogs,
    error:
      installRes.ok && recheck.status === "installed"
        ? null
        : installRes.ok
          ? `安装命令已执行，但仍未检测到 ${dep.name}，请检查 PATH 环境变量。`
          : `安装命令执行失败（exit ${installRes.code ?? 1}）`,
    checkedAt: recheck.checkedAt,
  };
}
