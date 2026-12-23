import type { bootTips } from "./bootTips";

declare const __BOOT_TIPS__: Record<string, typeof bootTips>;

// Keep the selected example when React replaces the initial HTML splash.
let index: number | undefined;
let manual = false;

export function mountBootTips(container: HTMLElement, locale: string) {
  const copy = __BOOT_TIPS__[locale] ?? __BOOT_TIPS__.en;
  if (!copy) return;

  index ??= Math.floor(Math.random() * copy.examples.length);
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  status.textContent = copy.status;
  const label = document.createElement("span");
  label.textContent = copy.label;
  const next = document.createElement("button");
  next.type = "button";
  next.textContent = copy.next;
  const header = document.createElement("div");
  header.append(label, next);
  const example = document.createElement("p");
  example.textContent = copy.examples[index]!;
  const panel = document.createElement("div");
  panel.id = "boot-example";
  panel.append(header, example);
  container.lang = locale;
  container.replaceChildren(status, panel);

  let timer: number | undefined;
  const advance = () => {
    if (!container.isConnected) return;
    index = ((index ?? 0) + 1) % copy.examples.length;
    example.textContent = copy.examples[index]!;
    if (!manual) timer = window.setTimeout(advance, 6000);
  };
  next.onclick = () => {
    window.clearTimeout(timer);
    manual = true;
    example.setAttribute("aria-live", "polite");
    advance();
  };
  if (!manual && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    timer = window.setTimeout(advance, 6000);
  }
  return () => window.clearTimeout(timer);
}
