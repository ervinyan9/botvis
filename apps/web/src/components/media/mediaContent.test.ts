import { expect, it, vi } from "vite-plus/test";

import {
  downloadFile,
  downloadMedia,
  ensureMediaFileNameExtension,
  readMediaPng,
} from "./mediaContent";

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

it("copies a data URL image without fetching it", async () => {
  // The desktop renderer's connect-src rejects data: URLs the way fetch rejects a CORS failure.
  using fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
  const src = `data:image/png;base64,${btoa(String.fromCharCode(...PNG_BYTES))}`;

  const png = await readMediaPng(src);

  expect(fetch).not.toHaveBeenCalled();
  expect(png.type).toBe("image/png");
  expect([...new Uint8Array(await png.arrayBuffer())]).toEqual(PNG_BYTES);
});

it("decodes percent-escaped bytes in a non-base64 data URL", async () => {
  const escaped = PNG_BYTES.map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join("");
  const src = `data:image/png,${escaped}`;

  const png = await readMediaPng(src);

  expect([...new Uint8Array(await png.arrayBuffer())]).toEqual(PNG_BYTES);
});

it("accepts any case in the scheme and base64 marker, and escapes in base64", async () => {
  const base64 = btoa(String.fromCharCode(...PNG_BYTES)).replaceAll("=", "%3D");

  const png = await readMediaPng(`DATA:image/png;BASE64,${base64}`);

  expect([...new Uint8Array(await png.arrayBuffer())]).toEqual(PNG_BYTES);
});

it("ignores the URL fragment when decoding a data URL", async () => {
  const src = `data:image/png;base64,${btoa(String.fromCharCode(...PNG_BYTES))}#preview`;

  const png = await readMediaPng(src);

  expect([...new Uint8Array(await png.arrayBuffer())]).toEqual(PNG_BYTES);
});

it.each(["data:image/png;base64,%%%", "data:image/png"])(
  "reports malformed inline media: %s",
  async (src) => {
    await expect(readMediaPng(src)).rejects.toThrow("This inline media could not be decoded.");
  },
);

it("keeps remote media on the fetch path", async () => {
  const png = new Blob([new Uint8Array(PNG_BYTES)], { type: "image/png" });
  using fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(png));

  expect(await readMediaPng("https://example.com/image.png")).toEqual(png);
  expect(fetch).toHaveBeenCalledWith("https://example.com/image.png");
});

it("reads media the renderer cannot fetch through the desktop main process", async () => {
  using fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
  const readMedia = vi.fn().mockResolvedValue({
    status: 200,
    mimeType: "image/png",
    data: new Uint8Array(PNG_BYTES),
  });
  vi.stubGlobal("window", { desktopBridge: { readMedia } });
  try {
    const png = await readMediaPng("https://example.com/image.png");

    expect(fetch).toHaveBeenCalledOnce();
    expect(readMedia).toHaveBeenCalledWith("https://example.com/image.png");
    expect([...new Uint8Array(await png.arrayBuffer())]).toEqual(PNG_BYTES);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("infers a file extension from MIME type only when the filename lacks one", () => {
  expect(ensureMediaFileNameExtension("paste-md-xhs-cover-v2.png", "image/jpeg")).toBe(
    "paste-md-xhs-cover-v2.png",
  );
  expect(ensureMediaFileNameExtension("image", "image/png")).toBe("image.png");
  expect(ensureMediaFileNameExtension("Mermaid diagram", "image/svg+xml; charset=utf-8")).toBe(
    "Mermaid diagram.svg",
  );
  expect(ensureMediaFileNameExtension("", "image/webp")).toBe("media.webp");
});

it("saves media through the desktop native dialog when desktopBridge.saveMedia is available", async () => {
  const saveMedia = vi
    .fn()
    .mockResolvedValue({ saved: true, path: "/Users/me/Downloads/cover.png" });
  vi.stubGlobal("window", { desktopBridge: { saveMedia } });
  const src = `data:image/png;base64,${btoa(String.fromCharCode(...PNG_BYTES))}`;
  try {
    await downloadMedia(src, "cover");

    expect(saveMedia).toHaveBeenCalledOnce();
    const call = saveMedia.mock.calls[0]?.[0];
    expect(call?.name).toBe("cover.png");
    expect(call?.mimeType).toBe("image/png");
    expect([...call.data]).toEqual(PNG_BYTES);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("falls back to an attached anchor download when desktopBridge.saveMedia is absent", async () => {
  const click = vi.fn();
  const remove = vi.fn();
  const append = vi.fn();
  const anchor = { href: "", download: "", rel: "", style: { display: "" }, click, remove };
  const createObjectURL = vi.fn().mockReturnValue("blob:test-image");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("window", {});
  vi.stubGlobal("document", {
    createElement: vi.fn().mockReturnValue(anchor),
    body: { append },
  });
  using _createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation(createObjectURL);
  using _revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(revokeObjectURL);
  const src = `data:image/png;base64,${btoa(String.fromCharCode(...PNG_BYTES))}`;
  try {
    await downloadMedia(src, "cover");

    expect(append).toHaveBeenCalledWith(anchor);
    expect(anchor.href).toBe("blob:test-image");
    expect(anchor.download).toBe("cover.png");
    expect(click).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("downloads generic files including HTML without rejecting text/html or altering extensionless names", async () => {
  const html = "<!doctype html><html><body>report</body></html>";
  using fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(html, { headers: { "Content-Type": "text/html" } }));
  const saveMedia = vi
    .fn()
    .mockResolvedValue({ saved: true, path: "/Users/me/Downloads/Makefile" });
  vi.stubGlobal("window", { desktopBridge: { saveMedia } });
  try {
    await downloadFile("https://example.com/api/assets/tok/Makefile", "Makefile");

    expect(fetch).toHaveBeenCalledOnce();
    expect(saveMedia).toHaveBeenCalledOnce();
    const call = saveMedia.mock.calls[0]?.[0];
    expect(call?.name).toBe("Makefile");
    expect(new TextDecoder().decode(call?.data)).toBe(html);
  } finally {
    vi.unstubAllGlobals();
  }
});
