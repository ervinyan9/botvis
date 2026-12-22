import * as NodeChildProcess from "node:child_process";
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

export interface CommandExecResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly code?: number | string | null;
}

export type CommandExecutor = (
  command: string,
  args: ReadonlyArray<string>,
  options?: { readonly timeoutMs?: number },
) => Promise<CommandExecResult>;

function buildAugmentedEnv(): NodeJS.ProcessEnv {
  const existingPath = process.env.PATH ?? "";
  const extraDirs = ["/opt/homebrew/bin", "/usr/local/bin", `${process.env.HOME ?? ""}/.local/bin`];
  const merged = [...extraDirs, ...existingPath.split(":").filter(Boolean)];
  const deduped = [...new Set(merged)];
  return {
    ...process.env,
    PATH: deduped.join(":"),
    HOMEBREW_NO_AUTO_UPDATE: "1",
    HOMEBREW_NO_ENV_HINTS: "1",
  };
}

export const defaultCommandExecutor: CommandExecutor = async (command, args, options) => {
  try {
    const result = await execFileAsync(command, [...args], {
      env: buildAugmentedEnv(),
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

async function resolveBinaryPath(binary: string, exec: CommandExecutor): Promise<string | null> {
  if (!SAFE_BINARY_NAME_RE.test(binary)) return null;
  const locator = NodePath.sep === "\\" ? "where" : "which";
  const res = await exec(locator, [binary], { timeoutMs: 5_000 });
  if (!res.ok) return null;
  const firstLine = res.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine ?? null;
}

async function detectPackageManagerAvailability(
  exec: CommandExecutor,
): Promise<Record<BotTemplateDependencyInstallMethod, boolean>> {
  const [brewPath, pipPath, npmPath] = await Promise.all([
    resolveBinaryPath("brew", exec),
    resolveBinaryPath("pip3", exec),
    resolveBinaryPath("npm", exec),
  ]);
  return {
    brew: Boolean(brewPath),
    pip: Boolean(pipPath),
    npm: Boolean(npmPath),
    manual: false,
  };
}

async function checkSingleDependency(
  dep: BotTemplateDependency,
  availableManagers: Record<BotTemplateDependencyInstallMethod, boolean>,
  exec: CommandExecutor,
): Promise<BotTemplateDependencyCheckItem> {
  const checkedAt = new Date().toISOString();
  const method: BotTemplateDependencyInstallMethod = dep.installMethod ?? "manual";
  const hasValidPkg = Boolean(dep.installPackage && SAFE_PACKAGE_NAME_RE.test(dep.installPackage));
  const installable = method !== "manual" && hasValidPkg && availableManagers[method];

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
        installMethod: method,
        installCommandPreview: dep.installCommandPreview ?? null,
        docsUrl: dep.docsUrl ?? null,
        message: "Invalid dependency binary declaration",
        checkedAt,
      };
    }

    const detectedPath = await resolveBinaryPath(binary, exec);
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
        installMethod: method,
        installCommandPreview: dep.installCommandPreview ?? null,
        docsUrl: dep.docsUrl ?? null,
        message: installable
          ? `未检测到 ${binary}，支持在线一键安装`
          : `未检测到 ${binary}，请先安装对应包管理器或手动安装`,
        checkedAt,
      };
    }

    const versionArgs = dep.checkArgs && dep.checkArgs.length > 0 ? dep.checkArgs : ["--version"];
    const versionRes = await exec(binary, versionArgs, { timeoutMs: 8_000 });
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
      installMethod: method,
      installCommandPreview: dep.installCommandPreview ?? null,
      docsUrl: dep.docsUrl ?? null,
      message: null,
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
        installMethod: method,
        installCommandPreview: dep.installCommandPreview ?? null,
        docsUrl: dep.docsUrl ?? null,
        message: "Invalid python package declaration",
        checkedAt,
      };
    }
    const res = await exec("python3", ["-m", "pip", "show", pkg], { timeoutMs: 10_000 });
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
        detectedPath: null,
        installable,
        installMethod: method,
        installCommandPreview: dep.installCommandPreview ?? null,
        docsUrl: dep.docsUrl ?? null,
        message: null,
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
      installMethod: method,
      installCommandPreview: dep.installCommandPreview ?? null,
      docsUrl: dep.docsUrl ?? null,
      message: `未检测到 Python 包 ${pkg}`,
      checkedAt,
    };
  }

  // npm_package
  const pkg = dep.installPackage?.trim() ?? "";
  const res =
    pkg && SAFE_PACKAGE_NAME_RE.test(pkg)
      ? await exec("npm", ["list", "-g", pkg, "--depth=0"], { timeoutMs: 10_000 })
      : { ok: false, stdout: "", stderr: "Invalid package" };
  return {
    dependencyId: dep.id,
    name: dep.name,
    kind: dep.kind,
    required: dep.required,
    description: dep.description,
    status: res.ok ? "installed" : "missing",
    detectedVersion: res.ok ? extractVersionString(res.stdout) : null,
    detectedPath: null,
    installable,
    installMethod: method,
    installCommandPreview: dep.installCommandPreview ?? null,
    docsUrl: dep.docsUrl ?? null,
    message: res.ok ? null : `未检测到全局 npm 包 ${pkg}`,
    checkedAt,
  };
}

export async function checkTemplateDependencies(
  template: BotTemplate,
  options?: { readonly exec?: CommandExecutor },
): Promise<BotTemplateDependencyCheckResult> {
  const exec = options?.exec ?? defaultCommandExecutor;
  const deps = template.dependencies ?? [];
  const checkedAt = new Date().toISOString();
  if (deps.length === 0) {
    return {
      templateId: template.id,
      allRequiredSatisfied: true,
      checkedAt,
      items: [],
    };
  }
  const availableManagers = await detectPackageManagerAvailability(exec);
  const items = await Promise.all(
    deps.map((dep) => checkSingleDependency(dep, availableManagers, exec)),
  );
  const allRequiredSatisfied = items.every((item) => !item.required || item.status === "installed");
  return {
    templateId: template.id,
    allRequiredSatisfied,
    checkedAt,
    items,
  };
}

function buildInstallCommand(
  dep: BotTemplateDependency,
): { readonly cmd: string; readonly args: ReadonlyArray<string>; readonly preview: string } | null {
  const method = dep.installMethod ?? "manual";
  const pkg = dep.installPackage?.trim();
  if (!pkg || !SAFE_PACKAGE_NAME_RE.test(pkg)) return null;
  if (method === "brew") {
    return { cmd: "brew", args: ["install", pkg], preview: `brew install ${pkg}` };
  }
  if (method === "pip") {
    return {
      cmd: "pip3",
      args: ["install", "--user", "-U", pkg],
      preview: `pip3 install --user -U ${pkg}`,
    };
  }
  if (method === "npm") {
    return { cmd: "npm", args: ["install", "-g", pkg], preview: `npm install -g ${pkg}` };
  }
  return null;
}

export async function installTemplateDependency(
  template: BotTemplate,
  dependencyId: string,
  options?: { readonly exec?: CommandExecutor },
): Promise<BotTemplateDependencyInstallResult> {
  const exec = options?.exec ?? defaultCommandExecutor;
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
      logs: "",
      error: `Dependency '${dependencyId}' is not declared on template '${template.id}'`,
      checkedAt,
    };
  }

  const spec = buildInstallCommand(dep);
  if (!spec) {
    return {
      templateId: template.id,
      dependencyId,
      ok: false,
      status: "missing",
      detectedVersion: null,
      detectedPath: null,
      command: dep.installCommandPreview ?? null,
      logs: "",
      error: "该依赖不支持自动在线安装，请参考官方文档手动安装。",
      checkedAt,
    };
  }

  const managerPath = await resolveBinaryPath(spec.cmd, exec);
  if (!managerPath) {
    return {
      templateId: template.id,
      dependencyId,
      ok: false,
      status: "missing",
      detectedVersion: null,
      detectedPath: null,
      command: spec.preview,
      logs: "",
      error: `本机未找到包管理器 '${spec.cmd}'，无法自动执行 ${spec.preview}。`,
      checkedAt,
    };
  }

  const installRes = await exec(spec.cmd, spec.args, { timeoutMs: 180_000 });
  const combinedLogs = [installRes.stdout.trim(), installRes.stderr.trim()]
    .filter(Boolean)
    .join("\n")
    .slice(-8_000);

  const availableManagers = await detectPackageManagerAvailability(exec);
  const recheck = await checkSingleDependency(dep, availableManagers, exec);

  return {
    templateId: template.id,
    dependencyId,
    ok: installRes.ok && recheck.status === "installed",
    status: recheck.status,
    detectedVersion: recheck.detectedVersion,
    detectedPath: recheck.detectedPath,
    command: spec.preview,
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
