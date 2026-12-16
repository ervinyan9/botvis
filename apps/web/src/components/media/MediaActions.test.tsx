import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type AuthSessionState,
  type EditorId,
  type FileManagerRevealKind,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { createElement, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { RemoteOpenResolution } from "../../remoteOpen";

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const state = vi.hoisted(() => ({
  sessions: new Map<string, Pick<AuthSessionState, "authenticated" | "scopes">>(),
  remoteOpen: new Map<string, RemoteOpenResolution>(),
  serverConfigs: new Map<
    string,
    {
      readonly availableEditors: readonly EditorId[];
      readonly shellRevealInFileManager?: boolean;
      readonly shellRevealInFileManagerKind?: FileManagerRevealKind;
      readonly environment: { readonly platform: { readonly os: "darwin" | "linux" | "windows" } };
    }
  >(),
  mint: vi.fn(),
  openInEditor: vi.fn(),
  download: vi.fn(),
  downloadFile: vi.fn(),
  png: vi.fn(),
  showMenu: vi.fn(),
  openFile: vi.fn(),
  clipboard: vi.fn(),
  copyText: vi.fn(),
  menuFinished: null as (() => void) | null,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useCallback: <A,>(callback: A) => callback,
  useRef: <A,>(current: A) => ({ current }),
  useState: <A,>(initial: A) => [initial, () => {}],
}));
vi.mock("../../hooks/useCopyToClipboard", () => ({ writeTextToClipboard: state.copyText }));
vi.mock("../../localApi", () => ({
  readLocalApi: () => ({ contextMenu: { show: state.showMenu } }),
}));
vi.mock("../../state/assets", () => ({ assetEnvironment: { createUrl: {} } }));
vi.mock("../../state/shell", () => ({ shellEnvironment: { openInEditor: {} } }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { configValueAtom: (environmentId: string) => `config:${environmentId}` },
}));
vi.mock("../../remoteOpen", () => ({
  remoteOpenResolutionAtom: (environmentId: string) => `remote-open:${environmentId}`,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.openInEditor }));
vi.mock("../../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => state.mint }));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: (environmentId: string) => `session:${environmentId}` },
  readEnvironmentScope: (environmentId: string, scope: string) => {
    const session = state.sessions.get(environmentId);
    return session?.authenticated === true && (session.scopes?.includes(scope as never) ?? false);
  },
  readPreparedConnection: () => ({ httpBaseUrl: "https://host.test" }),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atomKey: string | null) => {
    const environmentId = atomKey?.replace(/^session:/, "") ?? "";
    return {
      data: state.sessions.get(environmentId) ?? null,
      error: null,
    };
  },
}));
vi.mock("../../rpc/atomRegistry", () => ({
  appAtomRegistry: {
    get: (atomKey: string) => {
      if (atomKey.startsWith("remote-open:")) {
        return (
          state.remoteOpen.get(atomKey.slice("remote-open:".length)) ?? {
            state: { mode: "local-exec" },
            isResolved: false,
          }
        );
      }
      if (atomKey.startsWith("config:")) {
        return state.serverConfigs.get(atomKey.slice("config:".length)) ?? null;
      }
      const environmentId = atomKey.replace(/^session:/, "");
      const session = state.sessions.get(environmentId);
      return session === undefined ? AsyncResult.initial() : AsyncResult.success(session);
    },
  },
}));
vi.mock("./mediaContent", () => ({
  downloadFile: state.downloadFile,
  downloadMedia: state.download,
  readMediaPng: state.png,
}));
vi.mock("../ui/tooltip", () => ({
  Tooltip: "Tooltip",
  TooltipTrigger: "TooltipTrigger",
  TooltipPopup: "TooltipPopup",
}));
vi.mock("../ui/toast", () => ({
  stackedThreadToast: <A,>(toast: A) => toast,
  toastManager: {
    add: (toast: { type: string }) => {
      if (toast.type !== "loading") state.menuFinished?.();
      return "toast";
    },
    update: () => state.menuFinished?.(),
  },
}));

import { MediaActions, useMediaActions, type MediaActionSource } from "./MediaActions";

const environmentId = EnvironmentId.make("media-environment");
const threadId = ThreadId.make("media-thread");
const granted: Pick<AuthSessionState, "authenticated" | "scopes"> = {
  authenticated: true,
  scopes: [AuthFilesystemReadScope],
};
const denied: Pick<AuthSessionState, "authenticated" | "scopes"> = {
  authenticated: true,
  scopes: [],
};

function hostSource(_tag: "workspace-file" | "media-file" = "media-file"): MediaActionSource {
  return {
    kind: "image",
    name: "image.png",
    src: null,
    asset: { environmentId, resource: { _tag, threadId, path: "/repo/image.png" } },
    reference: { kind: "file", path: "/repo/image.png", relativePath: "image.png" },
    onOpenFile: state.openFile,
  };
}

function openMenu(source: MediaActionSource) {
  const find = (node: ReactNode): ((event: unknown) => void) | undefined => {
    if (Array.isArray(node)) return node.map(find).find((handler) => handler !== undefined);
    if (!isValidElement<{ children?: ReactNode; onContextMenu?: (event: unknown) => void }>(node))
      return undefined;
    return node.props.onContextMenu ?? find(node.props.children);
  };
  const handler = find(MediaActions({ source, children: createElement("img") }));
  if (!handler) throw new Error("Media menu handler missing");
  handler({
    defaultPrevented: false,
    preventDefault() {},
    stopPropagation() {},
    currentTarget: { getBoundingClientRect: () => ({ left: 0, bottom: 0 }) },
    clientX: 1,
    clientY: 1,
  });
}

beforeEach(() => {
  state.sessions.clear();
  state.sessions.set(environmentId, denied);
  state.remoteOpen.clear();
  state.remoteOpen.set(environmentId, {
    state: { mode: "local-exec" },
    isResolved: true,
  });
  state.serverConfigs.clear();
  state.serverConfigs.set(environmentId, {
    availableEditors: ["file-manager"],
    shellRevealInFileManager: true,
    shellRevealInFileManagerKind: "finder",
    environment: { platform: { os: "darwin" } },
  });
  state.mint
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ relativeUrl: "/api/assets/image.png", expiresAt: 1 }));
  state.openInEditor.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.download.mockReset().mockResolvedValue(undefined);
  state.downloadFile.mockReset().mockResolvedValue(undefined);
  state.png.mockReset().mockResolvedValue(new Blob(["png"], { type: "image/png" }));
  state.showMenu.mockReset().mockResolvedValue(null);
  state.openFile.mockReset();
  state.copyText.mockReset().mockResolvedValue(true);
  state.menuFinished = null;
  class TestClipboardItem {
    constructor(readonly items: Record<string, Promise<Blob>>) {}
  }
  state.clipboard.mockReset().mockImplementation(async (items: TestClipboardItem[]) => {
    await Promise.all(items.flatMap((item) => Object.values(item.items)));
  });
  vi.stubGlobal("ClipboardItem", TestClipboardItem);
  vi.stubGlobal("navigator", { clipboard: { write: state.clipboard } });
});

afterEach(() => vi.unstubAllGlobals());

it.each(["workspace-file", "media-file"] as const)(
  "disables denied %s byte actions and prevents imperative requests",
  async (_tag) => {
    const source = hostSource(_tag);
    openMenu(source);
    expect(state.showMenu).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: "save", disabled: true }),
        expect.objectContaining({ id: "copy-image", disabled: true }),
        expect.objectContaining({ id: "open-file", disabled: true }),
      ]),
      { x: 1, y: 1 },
    );
    await expect(useMediaActions(source).save()).rejects.toThrow("cannot read host files");
    await expect(useMediaActions(source).copyImage()).rejects.toThrow("cannot read host files");
    expect(state.mint).not.toHaveBeenCalled();
    expect(state.download).not.toHaveBeenCalled();
    expect(state.clipboard).not.toHaveBeenCalled();
  },
);

it.each(["save", "copy-image", "open-file"])(
  "rechecks access when %s is selected from an already open native menu",
  async (action) => {
    state.sessions.set(environmentId, granted);
    const choice = deferred<string>();
    const completed = deferred<void>();
    state.showMenu.mockReturnValue(choice.promise);
    state.menuFinished = () => completed.resolve();
    state.openFile.mockImplementation(() => completed.resolve());
    openMenu(hostSource());

    state.sessions.set(environmentId, denied);
    choice.resolve(action);
    await completed.promise;

    expect(state.mint).not.toHaveBeenCalled();
    expect(state.download).not.toHaveBeenCalled();
    expect(state.clipboard).not.toHaveBeenCalled();
    expect(state.openFile).not.toHaveBeenCalled();
  },
);

it("offers and runs Reveal in Finder for local host file media", async () => {
  state.sessions.set(environmentId, {
    authenticated: true,
    scopes: [AuthFilesystemReadScope, AuthOrchestrationOperateScope],
  });
  const choice = deferred<string>();
  const revealed = deferred<void>();
  state.showMenu.mockReturnValue(choice.promise);
  state.openInEditor.mockImplementation(async () => {
    revealed.resolve();
    return AsyncResult.success(undefined);
  });

  openMenu(hostSource());
  expect(state.showMenu).toHaveBeenCalledWith(
    expect.arrayContaining([
      expect.objectContaining({ id: "reveal-in-folder", label: "Reveal in Finder" }),
    ]),
    { x: 1, y: 1 },
  );

  choice.resolve("reveal-in-folder");
  await revealed.promise;
  expect(state.openInEditor).toHaveBeenCalledWith({
    environmentId,
    input: { cwd: "/repo/image.png", editor: "file-manager", reveal: true },
  });
});

it("omits reveal-in-folder on remote environments and rechecks access on open native menus", async () => {
  state.sessions.set(environmentId, {
    authenticated: true,
    scopes: [AuthFilesystemReadScope, AuthOrchestrationOperateScope],
  });
  state.remoteOpen.set(environmentId, {
    state: { mode: "remote-unavailable" },
    isResolved: true,
  });

  openMenu(hostSource());
  const remoteItems = state.showMenu.mock.calls[0]?.[0] as Array<{ id: string }>;
  expect(remoteItems.some((item) => item.id === "reveal-in-folder")).toBe(false);

  // Local environment opens menu, then loses operate scope before selection.
  state.showMenu.mockReset();
  state.remoteOpen.set(environmentId, { state: { mode: "local-exec" }, isResolved: true });
  const choice = deferred<string>();
  const completed = deferred<void>();
  state.showMenu.mockReturnValue(choice.promise);
  state.menuFinished = () => completed.resolve();
  openMenu(hostSource());

  state.sessions.set(environmentId, granted);
  choice.resolve("reveal-in-folder");
  await completed.promise;
  expect(state.openInEditor).not.toHaveBeenCalled();
});

it("offers Save file and Reveal in Finder for audio/file sources and saves via downloadFile", async () => {
  state.sessions.set(environmentId, {
    authenticated: true,
    scopes: [AuthFilesystemReadScope, AuthOrchestrationOperateScope],
  });
  const choice = deferred<string>();
  const saved = deferred<void>();
  state.showMenu.mockReturnValue(choice.promise);
  state.downloadFile.mockImplementation(async () => {
    saved.resolve();
  });

  openMenu({
    kind: "audio",
    name: "voice.mp3",
    src: null,
    environmentId,
    asset: {
      environmentId,
      resource: {
        _tag: "media-file",
        threadId,
        path: "/repo/voice.mp3",
        disposition: "attachment",
      },
    },
    reference: { kind: "file", path: "/repo/voice.mp3" },
  });

  expect(state.showMenu).toHaveBeenCalledWith(
    expect.arrayContaining([
      expect.objectContaining({ id: "reveal-in-folder", label: "Reveal in Finder" }),
      expect.objectContaining({ id: "save", label: "Save file" }),
    ]),
    { x: 1, y: 1 },
  );

  choice.resolve("save");
  await saved.promise;
  expect(state.downloadFile).toHaveBeenCalledWith(
    "https://host.test/api/assets/image.png",
    "voice.mp3",
  );
  expect(state.download).not.toHaveBeenCalled();
});
