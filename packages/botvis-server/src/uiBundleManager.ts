// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { UiBundleEntry, UiBundleState } from "@botvis/contracts";
import {
  bumpStaticUiBundleGeneration,
  registerStaticUiBundleProvider,
} from "../../../apps/server/src/extensionApi.ts";
import { NotFoundError, ValidationError } from "./errors.ts";

const SAFE_VERSION_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const POINTER_JSON_NAME = "current.json";
const POINTER_LINK_NAME = "current";

export interface InstallUiBundleInput {
  readonly version: string;
  readonly sourceDir?: string | undefined;
  readonly files?: Readonly<Record<string, string | Buffer>> | undefined;
  readonly activate?: boolean | undefined;
  readonly metadata?: Record<string, unknown> | undefined;
}

interface CurrentPointerRecord {
  readonly version: string;
  readonly updatedAt: string;
}

function countFilesRecursive(dir: string): number {
  let count = 0;
  if (!NodeFS.existsSync(dir)) return 0;
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      count += countFilesRecursive(fullPath);
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}

export class UiBundleManager {
  readonly bundlesDir: string;
  readonly currentPointerPath: string;
  private readonly currentJsonPath: string;
  private readonly now: () => Date;
  private readonly onChanged?: ((state: UiBundleState) => void) | undefined;
  private cachedActiveVersion: string | null = null;
  private cachedActiveDir: string | null = null;
  private cachedUpdatedAt: string | null = null;
  private unregisterProvider: (() => void) | null = null;

  constructor(options: {
    readonly bundlesDir: string;
    readonly now?: (() => Date) | undefined;
    readonly onChanged?: ((state: UiBundleState) => void) | undefined;
    readonly registerWithCoreHttp?: boolean | undefined;
  }) {
    this.bundlesDir = NodePath.resolve(options.bundlesDir);
    this.currentPointerPath = NodePath.join(this.bundlesDir, POINTER_LINK_NAME);
    this.currentJsonPath = NodePath.join(this.bundlesDir, POINTER_JSON_NAME);
    this.now = options.now ?? (() => new Date());
    this.onChanged = options.onChanged;
    NodeFS.mkdirSync(this.bundlesDir, { recursive: true });
    this.reloadFromDisk(false);
    if (options.registerWithCoreHttp !== false) {
      this.unregisterProvider = registerStaticUiBundleProvider(() => ({
        staticDir: this.cachedActiveDir,
        version: this.cachedActiveVersion,
      }));
    }
  }

  dispose(): void {
    this.unregisterProvider?.();
    this.unregisterProvider = null;
  }

  private assertValidVersion(version: string): string {
    const trimmed = version.trim();
    if (
      !SAFE_VERSION_RE.test(trimmed) ||
      trimmed === POINTER_LINK_NAME ||
      trimmed === POINTER_JSON_NAME
    ) {
      throw new ValidationError(
        `Invalid UI bundle version "${version}". Use alphanumeric characters, ".", "_", or "-".`,
      );
    }
    return trimmed;
  }

  private bundleDirFor(version: string): string {
    return NodePath.join(this.bundlesDir, version);
  }

  private readBundleMeta(bundleDir: string): Record<string, unknown> | undefined {
    const metaPath = NodePath.join(bundleDir, ".botvis-bundle.json");
    if (!NodeFS.existsSync(metaPath)) return undefined;
    try {
      const parsed = JSON.parse(NodeFS.readFileSync(metaPath, "utf8")) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : undefined;
    } catch {
      return undefined;
    }
  }

  private resolvePointerOnDisk(): {
    version: string | null;
    dir: string | null;
    updatedAt: string | null;
  } {
    // 1. Check `current` symlink first (supports external atomic symlink swaps).
    try {
      const stat = NodeFS.lstatSync(this.currentPointerPath);
      if (stat.isSymbolicLink() || stat.isDirectory()) {
        const real = NodeFS.realpathSync(this.currentPointerPath);
        if (NodeFS.existsSync(NodePath.join(real, "index.html"))) {
          const version = NodePath.basename(real);
          const jsonRec = this.readCurrentJson();
          return {
            version,
            dir: real,
            updatedAt: jsonRec?.version === version ? jsonRec.updatedAt : stat.mtime.toISOString(),
          };
        }
      }
    } catch {
      // Fall through to current.json pointer.
    }

    // 2. Fallback to current.json pointer (cross-platform when symlinks are disabled).
    const jsonRec = this.readCurrentJson();
    if (jsonRec) {
      const targetDir = this.bundleDirFor(jsonRec.version);
      if (NodeFS.existsSync(NodePath.join(targetDir, "index.html"))) {
        return { version: jsonRec.version, dir: targetDir, updatedAt: jsonRec.updatedAt };
      }
    }

    return { version: null, dir: null, updatedAt: null };
  }

  private readCurrentJson(): CurrentPointerRecord | null {
    if (!NodeFS.existsSync(this.currentJsonPath)) return null;
    try {
      const parsed = JSON.parse(NodeFS.readFileSync(this.currentJsonPath, "utf8")) as {
        version?: unknown;
        updatedAt?: unknown;
      };
      if (typeof parsed.version === "string" && parsed.version.trim()) {
        return {
          version: parsed.version.trim(),
          updatedAt:
            typeof parsed.updatedAt === "string" ? parsed.updatedAt : this.now().toISOString(),
        };
      }
    } catch {
      // Ignore corrupt pointer file.
    }
    return null;
  }

  getActiveStaticDir(): string | null {
    return this.cachedActiveDir;
  }

  getActiveVersion(): string | null {
    return this.cachedActiveVersion;
  }

  reloadFromDisk(notify = true): UiBundleState {
    const resolved = this.resolvePointerOnDisk();
    const changed =
      resolved.version !== this.cachedActiveVersion || resolved.dir !== this.cachedActiveDir;
    this.cachedActiveVersion = resolved.version;
    this.cachedActiveDir = resolved.dir;
    this.cachedUpdatedAt = resolved.updatedAt;
    bumpStaticUiBundleGeneration();
    const state = this.getState();
    if (notify && changed) {
      this.onChanged?.(state);
    }
    return state;
  }

  installBundle(input: InstallUiBundleInput): UiBundleState {
    const version = this.assertValidVersion(input.version);
    const destDir = this.bundleDirFor(version);
    const stagingDir = NodePath.join(
      this.bundlesDir,
      `.staging-${version}-${Date.now().toString(36)}`,
    );
    NodeFS.mkdirSync(stagingDir, { recursive: true });

    try {
      if (input.sourceDir) {
        const resolvedSource = NodePath.resolve(input.sourceDir);
        if (!NodeFS.existsSync(resolvedSource) || !NodeFS.statSync(resolvedSource).isDirectory()) {
          throw new ValidationError(
            `UI bundle source directory "${input.sourceDir}" does not exist`,
          );
        }
        NodeFS.cpSync(resolvedSource, stagingDir, { recursive: true });
      } else if (input.files && Object.keys(input.files).length > 0) {
        for (const [rawRel, content] of Object.entries(input.files)) {
          const normalized = NodePath.normalize(rawRel).replace(/^[/\\]+/, "");
          if (!normalized || normalized.startsWith("..") || normalized.includes("\0")) {
            throw new ValidationError(`Invalid relative file path "${rawRel}" in UI bundle`);
          }
          const target = NodePath.resolve(stagingDir, normalized);
          if (!target.startsWith(`${stagingDir}${NodePath.sep}`) && target !== stagingDir) {
            throw new ValidationError(`Bundle file path escapes bundle root: "${rawRel}"`);
          }
          NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
          if (Buffer.isBuffer(content)) {
            NodeFS.writeFileSync(target, content);
          } else {
            NodeFS.writeFileSync(target, content, "utf8");
          }
        }
      } else {
        throw new ValidationError(
          "Provide either 'sourceDir' or non-empty 'files' to install a UI bundle",
        );
      }

      if (!NodeFS.existsSync(NodePath.join(stagingDir, "index.html"))) {
        throw new ValidationError("UI bundle must contain an 'index.html' entry file");
      }

      const installedAt = this.now().toISOString();
      NodeFS.writeFileSync(
        NodePath.join(stagingDir, ".botvis-bundle.json"),
        JSON.stringify(
          {
            version,
            installedAt,
            ...(input.metadata ? { metadata: input.metadata } : {}),
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );

      NodeFS.rmSync(destDir, { recursive: true, force: true });
      NodeFS.renameSync(stagingDir, destDir);
    } catch (err) {
      NodeFS.rmSync(stagingDir, { recursive: true, force: true });
      throw err;
    }

    if (input.activate) {
      return this.activateBundle(version);
    }
    return this.getState();
  }

  activateBundle(rawVersion: string): UiBundleState {
    const version = this.assertValidVersion(rawVersion);
    const targetDir = this.bundleDirFor(version);
    if (!NodeFS.existsSync(NodePath.join(targetDir, "index.html"))) {
      throw new NotFoundError(`UI bundle version "${version}" is not installed`);
    }

    const updatedAt = this.now().toISOString();
    const tmpLink = NodePath.join(this.bundlesDir, `.current.tmp.${process.pid}.${Date.now()}`);
    try {
      NodeFS.rmSync(tmpLink, { recursive: true, force: true });
      NodeFS.symlinkSync(targetDir, tmpLink, "dir");
      NodeFS.renameSync(tmpLink, this.currentPointerPath);
    } catch {
      NodeFS.rmSync(tmpLink, { recursive: true, force: true });
    }

    const tmpJson = `${this.currentJsonPath}.tmp.${process.pid}`;
    NodeFS.writeFileSync(tmpJson, JSON.stringify({ version, updatedAt }, null, 2) + "\n", "utf8");
    NodeFS.renameSync(tmpJson, this.currentJsonPath);

    this.cachedActiveVersion = version;
    this.cachedActiveDir = targetDir;
    this.cachedUpdatedAt = updatedAt;
    bumpStaticUiBundleGeneration();

    const state = this.getState();
    this.onChanged?.(state);
    return state;
  }

  getState(): UiBundleState {
    NodeFS.mkdirSync(this.bundlesDir, { recursive: true });
    const entries = NodeFS.readdirSync(this.bundlesDir, { withFileTypes: true });
    const bundles: UiBundleEntry[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || entry.name === POINTER_LINK_NAME) continue;
      const dir = NodePath.join(this.bundlesDir, entry.name);
      if (!NodeFS.existsSync(NodePath.join(dir, "index.html"))) continue;
      const stat = NodeFS.statSync(dir);
      const meta = this.readBundleMeta(dir);
      bundles.push({
        version: entry.name,
        dir,
        installedAt:
          typeof meta?.installedAt === "string" ? meta.installedAt : stat.mtime.toISOString(),
        active: this.cachedActiveVersion === entry.name,
        assetCount: countFilesRecursive(dir),
        hasManifest: NodeFS.existsSync(NodePath.join(dir, ".vite", "manifest.json")),
        ...(meta?.metadata && typeof meta.metadata === "object"
          ? { metadata: meta.metadata as Record<string, unknown> }
          : {}),
      });
    }
    bundles.sort((a, b) => b.installedAt.localeCompare(a.installedAt));
    return {
      bundlesDir: this.bundlesDir,
      currentPointerPath: this.currentPointerPath,
      activeVersion: this.cachedActiveVersion,
      activeStaticDir: this.cachedActiveDir,
      updatedAt: this.cachedUpdatedAt,
      bundles,
    };
  }
}
