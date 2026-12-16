import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vite-plus/test";

import {
  buildLeadingSlashCommandEdit,
  detectComposerTrigger,
  inlineTriggerRemovalRange,
  parseSideChatCommand,
  replaceTextRange,
  serializeComposerFileLink,
} from "./composerTrigger.ts";

interface MarkdownNode {
  readonly type: string;
  readonly value?: string;
  readonly children?: ReadonlyArray<MarkdownNode>;
}

function parsedLinkLabel(markdown: string): string | undefined {
  const textOf = (node: MarkdownNode): string =>
    node.value ?? (node.children ?? []).map(textOf).join("");
  const find = (node: MarkdownNode): MarkdownNode | undefined =>
    node.type === "link" ? node : node.children?.map(find).find(Boolean);
  const link = find(unified().use(remarkParse).parse(markdown) as MarkdownNode);
  return link && textOf(link);
}

describe("detectComposerTrigger", () => {
  it.each([
    ["Run /tmp/build.sh", "Run /tmp/build.sh".length],
    ["/etc/hosts", "/etc/hosts".length],
    ["Use /etc/hosts now", "Use /et".length],
    ["cmd /foo\\bar", "cmd /foo\\bar".length],
    ["/Windows\\System32", "/Windows\\System32".length],
  ])("keeps the path in %j out of the slash menu", (text, cursor) => {
    expect(detectComposerTrigger(text, cursor)).toBeNull();
  });

  it.each([
    ["/model", 0],
    ["Question\n/MODEL", 9],
  ])("offers typed %j as a slash command", (text, rangeStart) => {
    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "slash-command",
      query: text.slice(rangeStart + 1),
      rangeStart,
      rangeEnd: text.length,
    });
  });

  it("does not reopen a menu after /model arguments", () => {
    expect(detectComposerTrigger("/Model opus", "/Model opus".length)).toBeNull();
  });

  it.each([
    ["Use /", 4, ""],
    ["Use /review", 4, "review"],
    ["上线前需要部署。/", 8, ""],
    ["上线前需要部署。/goal", 8, "goal"],
    ["上线前A/B测试，/plan", 9, "plan"],
    ["看这个（/fleet", 4, "fleet"],
  ])("detects the inline slash token in %j", (text, rangeStart, query) => {
    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "slash-command",
      query,
      rangeStart,
      rangeEnd: text.length,
    });
  });

  it.each([
    "Use/review",
    "线上/线下",
    "上线前需要部署。/tmp/build.sh",
    "https://example.com/review",
    "Use /review ",
  ])("does not trigger for %j", (text) =>
    expect(detectComposerTrigger(text, text.length)).toBeNull(),
  );

  it.each([
    ["", "", ""],
    ["Compare ", "8737", ""],
    ["Compare (", "", ")"],
    ["Compare(", "fix-name", ")"],
    ["((", "fix_name", "))"],
    ["[", "8737", "]"],
    ["{", "8737", "}"],
    ["【", "修正", "】"],
  ])("keeps brackets outside the PR range after %j", (prefix, query, suffix) => {
    const text = `${prefix}#${query}`;
    expect(detectComposerTrigger(`${text}${suffix}`, text.length)).toEqual({
      kind: "pull-request",
      query,
      rangeStart: prefix.length,
      rangeEnd: text.length,
    });
  });

  it.each([
    "# Heading",
    "issue#123",
    "https://example.com/#123",
    "(#123)",
    "[issue#123",
    "[#_fix",
    "]#123",
  ])("does not detect a pull request in %j", (text) => {
    expect(detectComposerTrigger(text, text.length)).toBeNull();
  });

  it.each([
    ["@src/(#1", "path", "src/(#1"],
    ["$review(#1", "skill", "review(#1"],
  ])("keeps explicit completion for %j", (token, kind, query) => {
    const text = `Use ${token}`;
    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind,
      query,
      rangeStart: 4,
      rangeEnd: text.length,
    });
  });

  it.each(["$", "€", "𑿝"])("detects %s skill prefixes and their source range", (prefix) => {
    const text = `Use ${prefix}review`;
    expect(detectComposerTrigger(text, text.length)).toEqual({
      kind: "skill",
      query: "review",
      rangeStart: 4,
      rangeEnd: text.length,
    });
  });

  it.each([
    "budget $9.99",
    "only $.99",
    "about €20",
    "raise $10k",
    "$1,000",
    "£2e6",
    "raise $10k.",
  ])("does not open the skill menu for the amount in %j", (text) =>
    expect(detectComposerTrigger(text, text.length)).toBeNull(),
  );

  it.each(["$", "$1password", "$2fa"])("still detects the skill prefix %j", (text) => {
    expect(detectComposerTrigger(text, text.length)).toMatchObject({
      kind: "skill",
      query: text.slice(1),
    });
  });
});

describe("serializeComposerFileLink", () => {
  it("encodes markdown-sensitive destination characters", () => {
    expect(serializeComposerFileLink("docs/My File (draft).md")).toBe(
      "[My File (draft).md](docs/My%20File%20%28draft%29.md)",
    );
  });

  it("supports windows paths", () => {
    expect(serializeComposerFileLink("C:\\repo\\src\\index.ts")).toBe(
      "[index.ts](C:%5Crepo%5Csrc%5Cindex.ts)",
    );
  });

  it.each([
    ["pkg/__init__.py", "__init__.py"],
    ["notes/*draft*.md", "*draft*.md"],
  ])("renders the mention of %j with its file name as the label", (path, basename) => {
    expect(parsedLinkLabel(serializeComposerFileLink(path))).toBe(basename);
  });

  it("preserves paths that legitimately start with an at sign", () => {
    expect(serializeComposerFileLink("@scope/package.json")).toBe(
      "[package.json](@scope/package.json)",
    );
  });
});

describe("parseSideChatCommand", () => {
  it("reads an optional prompt after /side or /btw", () => {
    expect(parseSideChatCommand("/side")).toEqual({ prompt: "" });
    expect(parseSideChatCommand("  /SIDE  why does this fail?\nline two ")).toEqual({
      prompt: "why does this fail?\nline two",
    });
    expect(parseSideChatCommand("/btw check @src/a.ts")).toEqual({ prompt: "check @src/a.ts" });
  });

  it("ignores other commands and inline mentions", () => {
    expect(parseSideChatCommand("/sidebar")).toBeNull();
    expect(parseSideChatCommand("/btwx")).toBeNull();
    expect(parseSideChatCommand("ask /side later")).toBeNull();
  });
});

describe("inlineTriggerRemovalRange", () => {
  it.each([
    ["/model", 0, 6, ""],
    ["hello /model", 6, 12, "hello"],
    ["hello /model world", 6, 12, "hello world"],
    ["hello /model\nworld", 6, 12, "hello\nworld"],
    ["hello。/model", 6, 12, "hello。"],
    ["hello\n/model", 6, 12, "hello\n"],
  ])("removes the trigger in %j cleanly -> %j", (text, start, end, expected) => {
    const removal = inlineTriggerRemovalRange(text, start, end);
    expect(replaceTextRange(text, removal.start, removal.end, "").text).toBe(expected);
  });
});

describe("buildLeadingSlashCommandEdit", () => {
  it.each([
    ["/go", 0, 3, "goal", "/goal ", 6],
    ["/上线前需要部署", 0, 1, "goal", "/goal 上线前需要部署", 6],
    ["/go 上线前需要部署", 0, 3, "goal", "/goal 上线前需要部署", 6],
    ["  /go 上线前", 2, 5, "goal", "/goal 上线前", 6],
    ["上线前需要部署 /go", 8, 11, "goal", "/goal 上线前需要部署", 13],
    ["上线前需要部署。/go", 8, 11, "goal", "/goal 上线前需要部署。", 14],
    ["上线前 /go 需要部署", 4, 7, "goal", "/goal 上线前 需要部署", 10],
    ["  上线前需要部署 /go", 10, 13, "goal", "/goal 上线前需要部署", 13],
    ["第一行\n/go", 4, 7, "fleet", "/fleet 第一行\n", 11],
    ["/goal 上线前需要部署 /go", 14, 17, "goal", "/goal 上线前需要部署", 13],
    ["Check [app.ts](src/app.ts) /fl", 27, 30, "fleet", "/fleet Check [app.ts](src/app.ts)", 33],
  ])(
    "applies /%s to %j -> %j (cursor %d)",
    (text, rangeStart, rangeEnd, command, expectedText, expectedCursor) => {
      const edit = buildLeadingSlashCommandEdit(text, rangeStart, rangeEnd, command);
      const next = replaceTextRange(text, edit.rangeStart, edit.rangeEnd, edit.replacement);
      expect(next.text).toBe(expectedText);
      expect(edit.cursor).toBe(expectedCursor);
    },
  );
});
