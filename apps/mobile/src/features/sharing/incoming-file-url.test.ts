import { describe, expect, it } from "vite-plus/test";

import {
  inferMimeTypeFromFileName,
  isIncomingOpenFileUrl,
  sharePayloadFromOpenFileUrl,
} from "./incoming-file-url";

describe("incoming-file-url", () => {
  it("recognizes file:// URLs and rejects app deep links", () => {
    expect(isIncomingOpenFileUrl("file:///var/mobile/Documents/Inbox/report.zip")).toBe(true);
    expect(isIncomingOpenFileUrl("FILE:///tmp/a.log")).toBe(true);
    expect(isIncomingOpenFileUrl("botvis://threads/env/1")).toBe(false);
    expect(isIncomingOpenFileUrl("https://app.botvis.dev/threads/env/1")).toBe(false);
  });

  it("builds a file SharePayload for zip and common document/log files", () => {
    expect(
      sharePayloadFromOpenFileUrl(
        "file:///var/mobile/Containers/Data/Application/123/Documents/Inbox/gettoken-switch-diagnostics-20261222-104950.zip",
      ),
    ).toEqual({
      value:
        "file:///var/mobile/Containers/Data/Application/123/Documents/Inbox/gettoken-switch-diagnostics-20261222-104950.zip",
      shareType: "file",
      mimeType: "application/zip",
      originalName: "gettoken-switch-diagnostics-20261222-104950.zip",
    });

    expect(
      sharePayloadFromOpenFileUrl(
        "file:///Documents/Inbox/%E8%AF%8A%E6%96%AD%E6%97%A5%E5%BF%97.log",
      ),
    ).toEqual({
      value: "file:///Documents/Inbox/%E8%AF%8A%E6%96%AD%E6%97%A5%E5%BF%97.log",
      shareType: "file",
      mimeType: "text/plain",
      originalName: "诊断日志.log",
    });
  });

  it("infers MIME types for common extensions and falls back to octet-stream", () => {
    expect(inferMimeTypeFromFileName("archive.7z")).toBe("application/x-7z-compressed");
    expect(inferMimeTypeFromFileName("spec.pdf")).toBe("application/pdf");
    expect(inferMimeTypeFromFileName("sheet.xlsx")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(inferMimeTypeFromFileName("notes.md")).toBe("text/markdown");
    expect(inferMimeTypeFromFileName("unknown.customext")).toBe("application/octet-stream");
    expect(inferMimeTypeFromFileName("noextension")).toBe("application/octet-stream");
  });

  it("returns null for non-file URLs", () => {
    expect(sharePayloadFromOpenFileUrl("botvis://expo-sharing")).toBeNull();
  });
});
