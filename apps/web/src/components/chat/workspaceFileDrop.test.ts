// @effect-diagnostics nodeBuiltinImport:off - loads the embedded Wails desktop bridge script for drag/drop regression testing.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeVM from "node:vm";

import { describe, expect, it, vi } from "@effect/vitest";
import { makeWorkspaceFileDropHandlers, splitTransferredFiles } from "./workspaceFileDrop";

const WAILS_BRIDGE_SCRIPT_PATH = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../../../../desktop-wails/assets/wails-desktop-bridge.js",
);

describe("splitTransferredFiles", () => {
  it("separates copied folders from files before attachment validation", () => {
    const folder = new File([], "photos.png");
    const emptyFile = new File([], "empty.txt");
    const image = new File(["image"], "photo.png", { type: "image/png" });

    expect(
      splitTransferredFiles({
        files: [folder, emptyFile, image],
        items: [
          {
            kind: "string",
            getAsFile: () => null,
            webkitGetAsEntry: () => null,
          },
          {
            kind: "file",
            getAsFile: () => folder,
            webkitGetAsEntry: () => ({ isDirectory: true }),
          },
          {
            kind: "file",
            getAsFile: () => emptyFile,
            webkitGetAsEntry: () => ({ isDirectory: false }),
          },
          {
            kind: "file",
            getAsFile: () => image,
            webkitGetAsEntry: () => null,
          },
        ],
      }),
    ).toEqual({ files: [emptyFile, image], folders: [folder] });
  });

  it("ignores clipboard file items that cannot provide a file", () => {
    expect(
      splitTransferredFiles({
        files: [],
        items: [
          {
            kind: "file",
            getAsFile: () => null,
            webkitGetAsEntry: () => ({ isDirectory: true }),
          },
        ],
      }),
    ).toEqual({ files: [], folders: [] });
  });
});

describe("makeWorkspaceFileDropHandlers", () => {
  it("marks drop targets for Wails file drop and dispatches files and folders", () => {
    const setDragActive = vi.fn();
    const addFiles = vi.fn();
    const addFolders = vi.fn();
    const handlers = makeWorkspaceFileDropHandlers({ setDragActive, addFiles, addFolders });

    expect(handlers["data-file-drop-target"]).toBe("true");

    const file = new File(["hello"], "note.txt", { type: "text/plain" });
    const folder = new File([], "docs");
    const preventDefault = vi.fn();
    handlers.onDrop({
      dataTransfer: {
        types: ["Files"],
        files: [file, folder],
        items: [
          {
            kind: "file",
            getAsFile: () => file,
            webkitGetAsEntry: () => ({ isDirectory: false }),
          },
          {
            kind: "file",
            getAsFile: () => folder,
            webkitGetAsEntry: () => ({ isDirectory: true }),
          },
        ],
        dropEffect: "none",
      },
      relatedTarget: null,
      currentTarget: { contains: () => false },
      preventDefault,
    });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(setDragActive).toHaveBeenCalledWith(false);
    expect(addFiles).toHaveBeenCalledWith([file]);
    expect(addFolders).toHaveBeenCalledWith([folder]);
  });

  it("does not leave the workspace drop overlay stuck after Wails native file drop or trailing dragover", async () => {
    let isDragActive = false;
    const droppedFiles: File[] = [];
    const handlers = makeWorkspaceFileDropHandlers({
      setDragActive: (active) => {
        isDragActive = active;
      },
      addFiles: (files) => {
        droppedFiles.push(...files);
      },
      addFolders: () => {},
    });

    const target = {
      isConnected: true,
      contains: () => false,
      closest(selector: string) {
        return selector === "[data-file-drop-target]" ? target : null;
      },
      dispatchEvent(event: Event) {
        Object.defineProperty(event, "currentTarget", { value: target, configurable: true });
        const dragEvent = event as unknown as Parameters<typeof handlers.onDrop>[0];
        if (event.type === "dragenter") handlers.onDragEnter(dragEvent);
        else if (event.type === "dragover") handlers.onDragOver(dragEvent);
        else if (event.type === "dragleave") handlers.onDragLeave(dragEvent);
        else if (event.type === "drop") handlers.onDrop(dragEvent);
        return true;
      },
    };

    let hitElement: typeof target | null = target;
    let wailsNativeDragActive = false;
    const wailsRuntime = {
      flags: { enableFileDrop: true },
      handleDragEnter() {
        wailsNativeDragActive = true;
      },
      handleDragOver() {
        if (!wailsNativeDragActive) return;
      },
      handleDragLeave() {
        wailsNativeDragActive = false;
      },
      handlePlatformFileDrop() {
        wailsNativeDragActive = false;
      },
    };

    const sandboxWindow: Record<string, unknown> = {
      __BOTVIS_WAILS_INIT__: { platform: "darwin" },
      _wails: wailsRuntime,
      location: { href: "http://127.0.0.1/", origin: "http://127.0.0.1", hash: "" },
      addEventListener: () => {},
      removeEventListener: () => {},
      navigator: { platform: "MacIntel" },
    };
    sandboxWindow.top = sandboxWindow;

    const bridgeSource = NodeFS.readFileSync(WAILS_BRIDGE_SCRIPT_PATH, "utf8");
    const context = NodeVM.createContext({
      window: sandboxWindow,
      document: {
        elementFromPoint: () => hitElement,
        querySelector: () => target,
      },
      navigator: sandboxWindow.navigator,
      Event,
      File,
      URL,
      Headers,
      Request,
      console,
      fetch: async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      }),
    });
    NodeVM.runInContext(bridgeSource, context);

    const wails = sandboxWindow._wails as {
      handleDragEnter: () => void;
      handleDragOver: (x: number, y: number) => void;
      handleDragLeave: () => void;
      handlePlatformFileDrop: (filenames: string[], x: number, y: number) => void;
    };
    const bridge = sandboxWindow.__BOTVIS_WAILS__ as {
      handleNativeFileDrop: (payload: unknown) => void;
    };

    // 1. User drags file over chat workspace -> overlay appears.
    wails.handleDragEnter();
    wails.handleDragOver(120, 240);
    expect(isDragActive).toBe(true);

    // 2. Native drop starts -> overlay clears immediately before async file read finishes.
    wails.handlePlatformFileDrop(["/tmp/clip.mp4"], 120, 240);
    expect(isDragActive).toBe(false);

    // 3. Go delivers WindowFilesDropped -> file is attached and overlay stays hidden.
    bridge.handleNativeFileDrop({
      dropId: "drop-1",
      x: 120,
      y: 240,
      entries: [
        {
          index: 0,
          name: "clip.mp4",
          path: "/tmp/clip.mp4",
          mimeType: "video/mp4",
          size: 4,
          isDirectory: false,
        },
      ],
    });
    await vi.waitFor(() => {
      expect(droppedFiles).toHaveLength(1);
    });
    expect(droppedFiles[0]?.name).toBe("clip.mp4");
    expect(isDragActive).toBe(false);

    // 4. Trailing 50ms throttled handleDragOver arrives after drop -> must NOT reopen overlay.
    wails.handleDragOver(121, 241);
    expect(isDragActive).toBe(false);

    // 5. Trailing handleDragOver after handleDragLeave must NOT reopen overlay.
    wails.handleDragEnter();
    wails.handleDragOver(120, 240);
    expect(isDragActive).toBe(true);
    wails.handleDragLeave();
    expect(isDragActive).toBe(false);
    wails.handleDragOver(122, 242);
    expect(isDragActive).toBe(false);

    // 6. Dropping outside any file-drop target still clears hover overlay.
    wails.handleDragEnter();
    wails.handleDragOver(120, 240);
    expect(isDragActive).toBe(true);
    hitElement = null;
    wails.handlePlatformFileDrop(["/tmp/clip.mp4"], 10, 10);
    expect(isDragActive).toBe(false);
  });
});
