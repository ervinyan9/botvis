import { describe, expect, it } from "vite-plus/test";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  extractInitialEnrichedLinkUrls,
  markdownForNativeRendering,
  markdownHtmlTags,
  markdownWithInlineFileLinks,
  prepareNativeMarkdownCached,
} from "./markdownDocument";
import { markdownImageSources } from "./markdownImageSources";

describe("markdownDocument", () => {
  it("skips linking URLs inside unclosed HTML tags while linking normal prose URLs", () => {
    const insideTag = markdownWithInlineFileLinks(
      '<div data-url="https://inside.example.com/path" title="a < 1"',
      ENRICHED_INLINE_FILE_LINK_REGEX,
    );
    expect(insideTag).not.toContain("[https://inside.example.com/path]");

    const afterClosedTag = markdownWithInlineFileLinks(
      '<span data-x="1">ok</span> see https://outside.example.com/a and 1 < 2 https://second.example.com/b',
      ENRICHED_INLINE_FILE_LINK_REGEX,
    );
    expect(afterClosedTag).toContain(
      "[https://outside.example.com/a](<https://outside.example.com/a>)",
    );
    expect(afterClosedTag).toContain(
      "[https://second.example.com/b](<https://second.example.com/b>)",
    );
  });

  it("handles HTML tags surrounded by code spans and unmatched backticks cleanly", () => {
    const content = [
      "`<ignored-inline>`",
      "<div>visible-1</div>",
      "```html\n<ignored-fence>\n```",
      "`unclosed backtick <span>visible-2</span>",
    ].join("\n");
    const tags = markdownHtmlTags(content).map((match) => match[0]);
    expect(tags).toEqual(["<div>", "</div>", "<span>", "</span>"]);
  });

  it("renders URL-heavy messages with many prose links accurately", () => {
    const lines = Array.from(
      { length: 200 },
      (_, index) => `- Item ${index}: https://example.com/reports/${index}`,
    );
    const rendered = markdownForNativeRendering(lines.join("\n"), ENRICHED_INLINE_FILE_LINK_REGEX);
    expect(rendered).toContain("[https://example.com/reports/0](<https://example.com/reports/0>)");
    expect(rendered).toContain(
      "[https://example.com/reports/199](<https://example.com/reports/199>)",
    );
  });

  it("extracts initial enriched link URLs with CommonMark unescaping and deduplication", () => {
    const raw =
      "Check `/Users/yangkui/.botvis/mcp_config.json`, `/Users/yangkui/.botvis/mcp_config.json`, `C:\\work\\a.ts`, and https://example.com/report?a=1&b=2";
    const prepared = prepareNativeMarkdownCached(raw, ENRICHED_INLINE_FILE_LINK_REGEX);
    const urls = extractInitialEnrichedLinkUrls(prepared);
    expect(urls).toEqual([
      "/Users/yangkui/.botvis/mcp_config.json",
      "C:\\work\\a.ts",
      "https://example.com/report?a=1&b=2",
    ]);
    // Second call returns the cached output identically.
    expect(prepareNativeMarkdownCached(raw, ENRICHED_INLINE_FILE_LINK_REGEX)).toBe(prepared);
  });

  it("caches parsed markdown image sources and returns a shared empty array when absent", () => {
    const plain = "No images in this message.";
    expect(markdownImageSources(plain)).toEqual([]);
    expect(markdownImageSources(plain)).toBe(markdownImageSources("Another plain message"));

    const withImages =
      "![a](https://example.com/a.png)\n![b](https://example.com/a.png)\n![c](./b.png)";
    const first = markdownImageSources(withImages);
    expect(first).toEqual(["https://example.com/a.png", "./b.png"]);
    expect(markdownImageSources(withImages)).toBe(first);
  });
});
