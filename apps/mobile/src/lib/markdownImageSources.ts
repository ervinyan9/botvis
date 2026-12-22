import { parseMarkdownDocument, type MarkdownNode } from "./markdownDocument";

const EMPTY_IMAGE_SOURCES: readonly string[] = Object.freeze([]);
const IMAGE_SOURCES_CACHE_LIMIT = 128;
const imageSourcesCache = new Map<string, readonly string[]>();

export function markdownImageSources(markdown: string): readonly string[] {
  if (!markdown.includes("![") && !/<img[\s>]/i.test(markdown)) return EMPTY_IMAGE_SOURCES;
  const cached = imageSourcesCache.get(markdown);
  if (cached !== undefined) {
    imageSourcesCache.delete(markdown);
    imageSourcesCache.set(markdown, cached);
    return cached;
  }
  const sources = new Set<string>();
  const visit = (node: MarkdownNode) => {
    if (node.type === "image") sources.add(node.url);
    if ("children" in node) node.children.forEach(visit);
  };
  visit(parseMarkdownDocument(markdown));
  const result = sources.size === 0 ? EMPTY_IMAGE_SOURCES : Object.freeze([...sources]);
  imageSourcesCache.set(markdown, result);
  if (imageSourcesCache.size > IMAGE_SOURCES_CACHE_LIMIT) {
    const oldestKey = imageSourcesCache.keys().next().value;
    if (oldestKey !== undefined) {
      imageSourcesCache.delete(oldestKey);
    }
  }
  return result;
}
