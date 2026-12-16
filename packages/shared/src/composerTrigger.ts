export type ComposerTriggerKind = "path" | "pull-request" | "slash-command" | "skill";
export type ComposerSlashCommand = "model" | "plan" | "default";

export interface ComposerTrigger {
  kind: ComposerTriggerKind;
  query: string;
  rangeStart: number;
  rangeEnd: number;
}

function composerFileLinkBasename(path: string): string {
  const separatorIndex = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return separatorIndex >= 0 ? path.slice(separatorIndex + 1) : path;
}

// Emphasis markers too: `__init__.py` would otherwise render as bold "init.py",
// which no longer matches the path, so the label shows beside the chip.
function escapeMarkdownLinkLabel(label: string): string {
  return label.replace(/[\\[\]*_]/g, "\\$&");
}

function encodeMarkdownLinkDestination(path: string): string {
  return encodeURI(path)
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("#", "%23")
    .replaceAll("?", "%3F")
    .replaceAll("\\", "%5C");
}

export function serializeComposerFileLink(path: string): string {
  const label = escapeMarkdownLinkLabel(composerFileLinkBasename(path));
  return `[${label}](${encodeMarkdownLinkDestination(path)})`;
}

function clampCursor(text: string, cursor: number): number {
  if (!Number.isFinite(cursor)) return text.length;
  return Math.max(0, Math.min(text.length, Math.floor(cursor)));
}

function isWhitespace(char: string): boolean {
  return char === " " || char === "\n" || char === "\t" || char === "\r";
}

/** A second slash or backslash makes the whole word a path, even when the caret precedes it. */
function isPathWord(
  text: string,
  wordStart: number,
  cursor: number,
  isWhitespaceChar: (char: string) => boolean,
): boolean {
  let wordEnd = cursor;
  while (wordEnd < text.length && !isWhitespaceChar(text[wordEnd] ?? "")) {
    wordEnd += 1;
  }
  return /[/\\]/.test(text.slice(wordStart + 1, wordEnd));
}

/**
 * `$5`, `€9.99` and `$10k` are money, not skills. Matches the amounts the inline skill
 * token regexes already refuse to render as skills, plus the punctuation prose puts after
 * one (`$10k.`, `($5)`).
 */
export function isCurrencyAmountQuery(query: string): boolean {
  return /^\.?[0-9][0-9,._]*(?:[kKmMbBtT]|[eE][0-9]+)?[.,;:!?)]*$/.test(query);
}

export function detectComposerPullRequestTrigger(token: string, cursor: number) {
  if (/^[@\p{Sc}]/u.test(token)) return null;
  const match = /(?:^|\p{Ps})#([\p{L}\p{N}][\p{L}\p{N}_-]*)?$/u.exec(token);
  if (!match) return null;
  const query = match[1] ?? "";
  return {
    kind: "pull-request" as const,
    query,
    rangeStart: cursor - query.length - 1,
    rangeEnd: cursor,
  };
}

const CJK_SLASH_TRIGGER_BOUNDARY_RE = /(?:[，。；：！？（）【】「」『』《》])\/([^/\\]*)$/u;

export interface ComposerTextEdit {
  readonly rangeStart: number;
  readonly rangeEnd: number;
  readonly replacement: string;
  readonly cursor: number;
}

export function detectComposerSlashTrigger(
  text: string,
  token: string,
  tokenStart: number,
  cursor: number,
  isWhitespaceChar: (char: string) => boolean,
): ComposerTrigger | null {
  if (/^[@\p{Sc}]/u.test(token)) return null;

  let slashStart = -1;
  if (token.startsWith("/")) {
    slashStart = tokenStart;
  } else {
    const match = CJK_SLASH_TRIGGER_BOUNDARY_RE.exec(token);
    if (!match) return null;
    slashStart = cursor - (match[1]?.length ?? 0) - 1;
  }

  if (isPathWord(text, slashStart, cursor, isWhitespaceChar)) return null;
  return {
    kind: "slash-command",
    query: text.slice(slashStart + 1, cursor),
    rangeStart: slashStart,
    rangeEnd: cursor,
  };
}

export function detectComposerTrigger(
  text: string,
  cursorInput: number,
  isWhitespaceChar?: (char: string) => boolean,
): ComposerTrigger | null {
  const cursor = clampCursor(text, cursorInput);
  const wsCheck = isWhitespaceChar ?? isWhitespace;
  let tokenIdx = cursor - 1;
  while (tokenIdx >= 0 && !wsCheck(text[tokenIdx] ?? "")) {
    tokenIdx -= 1;
  }
  const tokenStart = tokenIdx + 1;

  const token = text.slice(tokenStart, cursor);
  const slashTrigger = detectComposerSlashTrigger(text, token, tokenStart, cursor, wsCheck);
  if (slashTrigger) return slashTrigger;
  const pullRequestTrigger = detectComposerPullRequestTrigger(token, cursor);
  if (pullRequestTrigger) return pullRequestTrigger;
  const skillPrefix = /^\p{Sc}/u.exec(token);
  if (skillPrefix) {
    if (isCurrencyAmountQuery(token.slice(skillPrefix[0].length))) return null;
    return {
      kind: "skill",
      query: token.slice(skillPrefix[0].length),
      rangeStart: tokenStart,
      rangeEnd: cursor,
    };
  }
  if (!token.startsWith("@")) {
    return null;
  }

  return {
    kind: "path",
    query: token.slice(1),
    rangeStart: tokenStart,
    rangeEnd: cursor,
  };
}

export function replaceTextRange(
  text: string,
  rangeStart: number,
  rangeEnd: number,
  replacement: string,
): { text: string; cursor: number } {
  const safeStart = Math.max(0, Math.min(text.length, rangeStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, rangeEnd));
  const nextText = `${text.slice(0, safeStart)}${replacement}${text.slice(safeEnd)}`;
  return { text: nextText, cursor: safeStart + replacement.length };
}

/**
 * Computes the range to delete when removing an inline trigger without leaving double spaces
 * or a dangling space at the end of a line.
 */
export function inlineTriggerRemovalRange(
  text: string,
  rangeStart: number,
  rangeEnd: number,
): { start: number; end: number } {
  const safeStart = Math.max(0, Math.min(text.length, rangeStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, rangeEnd));
  const precededBySpace = safeStart > 0 && text[safeStart - 1] === " ";
  const followedBySpace = text[safeEnd] === " ";
  const followedByLineEnd =
    safeEnd === text.length || text[safeEnd] === "\n" || text[safeEnd] === "\r";

  if (precededBySpace && followedBySpace) {
    return { start: safeStart, end: safeEnd + 1 };
  }
  if (precededBySpace && followedByLineEnd) {
    return { start: safeStart - 1, end: safeEnd };
  }
  return { start: safeStart, end: safeEnd };
}

/**
 * Builds a single-range edit for a slash command that must sit at the start of the message.
 * At prompt start (ignoring leading whitespace), replaces in place; mid-message, removes the
 * inline trigger and prepends `/<command> ` to the start while keeping the caret near the edit.
 */
export function buildLeadingSlashCommandEdit(
  text: string,
  rangeStart: number,
  rangeEnd: number,
  command: string,
): ComposerTextEdit {
  const safeStart = Math.max(0, Math.min(text.length, rangeStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, rangeEnd));
  const commandPrefix = `/${command} `;

  if (text.slice(0, safeStart).trim().length === 0) {
    const replaceEnd = text[safeEnd] === " " ? safeEnd + 1 : safeEnd;
    return {
      rangeStart: 0,
      rangeEnd: replaceEnd,
      replacement: commandPrefix,
      cursor: commandPrefix.length,
    };
  }

  const removal = inlineTriggerRemovalRange(text, safeStart, safeEnd);
  const beforeRemoval = text.slice(0, removal.start);
  const afterRemoval = text.slice(removal.end);
  const withoutTrigger = `${beforeRemoval}${afterRemoval}`;

  const leadingCommandMatch = /^\/(\S+)(?:\s|$)/.exec(withoutTrigger.trimStart());
  if (leadingCommandMatch?.[1]?.toLowerCase() === command.toLowerCase()) {
    return {
      rangeStart: removal.start,
      rangeEnd: removal.end,
      replacement: "",
      cursor: removal.start,
    };
  }

  const leadingHorizontalSpaces = /^[ \t]+/.exec(beforeRemoval)?.[0].length ?? 0;
  const normalizedPrefix = beforeRemoval.slice(leadingHorizontalSpaces);
  const replacement = `${commandPrefix}${normalizedPrefix}`;
  return {
    rangeStart: 0,
    rangeEnd: removal.end,
    replacement,
    cursor: replacement.length,
  };
}

/** `/clear` as the whole message arms a fresh session instead of sending. */
export function isClearComposerCommand(text: string): boolean {
  return /^\/clear\s*$/i.test(text.trim());
}

/** `/side [prompt]`, or its alias `/btw [prompt]`, as the whole message. */
export function parseSideChatCommand(text: string): { prompt: string } | null {
  const match = /^\/(?:side|btw)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return match ? { prompt: match[1]?.trim() ?? "" } : null;
}
