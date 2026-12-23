/**
 * Dynamic hot-swappable Web UI bundle provider hook for `apps/server/src/http.ts`.
 * Allows switching the active static UI directory (`~/.botvis/ui-bundles/<version>/`
 * via `current` pointer) at runtime without restarting the Core Server or interrupting
 * active agent runs and detached managed systems.
 */

export interface ActiveStaticUiBundle {
  readonly staticDir: string | null;
  readonly version: string | null;
}

type StaticUiBundleProvider = () => ActiveStaticUiBundle;

let activeProvider: StaticUiBundleProvider | null = null;
let bundleGeneration = 0;

export function registerStaticUiBundleProvider(provider: StaticUiBundleProvider): () => void {
  activeProvider = provider;
  bundleGeneration += 1;
  return () => {
    if (activeProvider === provider) {
      activeProvider = null;
      bundleGeneration += 1;
    }
  };
}

export function resolveDynamicStaticUiBundle(): ActiveStaticUiBundle & {
  readonly generation: number;
} {
  if (!activeProvider) {
    return { staticDir: null, version: null, generation: bundleGeneration };
  }
  const resolved = activeProvider();
  return {
    staticDir: resolved.staticDir,
    version: resolved.version,
    generation: bundleGeneration,
  };
}

export function bumpStaticUiBundleGeneration(): number {
  bundleGeneration += 1;
  return bundleGeneration;
}
