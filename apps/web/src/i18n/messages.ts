import { decodeOptions, getReactI18nCache, gtFallback, type useMessages } from "gt-react";

import { DEFAULT_LOCALE } from "./locales";

export type MessageResolver = ReturnType<typeof useMessages>;

let activeLocale = DEFAULT_LOCALE;
const resolvedMessageCache = new Map<string, string>();
const RESOLVED_MESSAGE_CACHE_MAX = 4096;

/** The runtime calls this once the locale's catalog is in GT's cache. */
export function setActiveLocale(locale: string): void {
  if (activeLocale !== locale) {
    activeLocale = locale;
    resolvedMessageCache.clear();
  }
}

/** The UI language for Intl formatting outside React; components use GT's `useLocale()`. */
export function getActiveLocale(): string {
  return activeLocale;
}

const SIMPLE_ICU_PLACEHOLDER = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;

/**
 * Fast path for plain strings and simple `{var}` string-interpolation templates
 * (no ICU plurals/selects, apostrophe escaping, or rich-text tags). Returns null
 * to fall back to `gtFallback` for any non-trivial ICU syntax or non-string value.
 */
function formatSimpleIcu(
  template: string,
  options: Record<string, unknown> | undefined,
): string | null {
  if (template.includes("'") || template.includes("<") || template.includes("#")) {
    return null;
  }
  const braceIdx = template.indexOf("{");
  if (braceIdx === -1) {
    return template.includes("}") ? null : template;
  }
  if (!options) return null;
  // Bail out if there are nested braces or complex ICU clauses (commas inside braces).
  let out = "";
  let lastIndex = 0;
  SIMPLE_ICU_PLACEHOLDER.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SIMPLE_ICU_PLACEHOLDER.exec(template)) !== null) {
    const start = match.index;
    const prefix = template.slice(lastIndex, start);
    if (prefix.includes("{") || prefix.includes("}")) return null;
    const val = options[match[1]!];
    if (typeof val === "string") {
      out += prefix + val;
    } else if (typeof val === "number" && Number.isInteger(val) && val >= 0 && val < 1000) {
      out += prefix + String(val);
    } else {
      return null;
    }
    lastIndex = SIMPLE_ICU_PLACEHOLDER.lastIndex;
  }
  const tail = template.slice(lastIndex);
  if (tail.includes("{") || tail.includes("}")) return null;
  return out + tail;
}

const decodedCache = new Map<string, ReturnType<typeof decodeOptions>>();

function getDecoded(message: string) {
  let decoded = decodedCache.get(message);
  if (decoded === undefined && !decodedCache.has(message)) {
    decoded = decodeOptions(message);
    if (decodedCache.size >= RESOLVED_MESSAGE_CACHE_MAX) {
      decodedCache.clear();
    }
    decodedCache.set(message, decoded);
  }
  return decoded;
}

function resolve(message: string, variables?: Parameters<MessageResolver>[1]): string {
  if (variables === undefined) {
    const cached = resolvedMessageCache.get(message);
    if (cached !== undefined) return cached;
  }
  const decoded = getDecoded(message);
  const options =
    typeof decoded?.$_source === "string"
      ? variables
        ? { ...decoded, ...variables }
        : decoded
      : (variables ?? {});
  const source = typeof decoded?.$_source === "string" ? decoded.$_source : message;
  // English never touches GT, so this also runs in unit tests where GT was never initialized.
  const target =
    activeLocale === DEFAULT_LOCALE
      ? undefined
      : getReactI18nCache().lookupTranslation(activeLocale, source, { ...options, $format: "ICU" });
  const template = typeof target === "string" ? target : source;
  // Untranslated text is English, so it takes English plural rules.
  const simple = formatSimpleIcu(template, options as Record<string, unknown>);
  const formatted =
    simple ??
    (typeof target === "string"
      ? gtFallback(target, { ...options, $locale: activeLocale, $_fallback: source })
      : gtFallback(source, { ...options, $locale: DEFAULT_LOCALE }));
  if (variables === undefined) {
    if (resolvedMessageCache.size >= RESOLVED_MESSAGE_CACHE_MAX) {
      resolvedMessageCache.clear();
    }
    resolvedMessageCache.set(message, formatted);
  }
  return formatted;
}

/**
 * Per-invocation cache around a `MessageResolver` for hot projection loops
 * (such as deriving 1,000+ timeline entries) where the same static descriptors
 * are formatted repeatedly within a single render.
 */
export function memoizeMessageResolver(resolver: MessageResolver): MessageResolver {
  const cache = new Map<string, string>();
  return ((message, variables) => {
    if (typeof message !== "string") return resolver(message, variables);
    if (variables === undefined) {
      const cached = cache.get(message);
      if (cached !== undefined) return cached;
      const formatted = resolver(message);
      cache.set(message, formatted);
      return formatted;
    }
    return resolver(message, variables);
  }) as MessageResolver;
}

/**
 * Resolves a `msg()` string in the current UI language, at call time. For code outside React
 * (toasts, stores, announcements). Components use `useMessages()` so they re-render on a switch.
 */
export const m = ((message, variables) =>
  typeof message === "string" ? resolve(message, variables) : message) as MessageResolver;
