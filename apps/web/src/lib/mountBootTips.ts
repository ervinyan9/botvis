import type { bootTips } from "./bootTips";

declare const __BOOT_TIPS__: Record<string, typeof bootTips>;

const TIP_INTERVAL_MS = 6000;
// Keep the same example and rotation schedule across the HTML-to-React handoff.
let rotation: { start: number; first: number } | undefined;

export function mountBootTips(container: HTMLElement, locale: string) {
  const copy = __BOOT_TIPS__[locale] ?? __BOOT_TIPS__.en;
  if (!copy) return;

  const status = document.createElement("div");
  status.setAttribute("role", "status");
  status.textContent = copy.status;
  const label = document.createElement("span");
  label.textContent = copy.label;
  const example = document.createElement("p");
  const panel = document.createElement("div");
  panel.id = "boot-example";
  panel.append(label, example);
  container.lang = locale;
  container.replaceChildren(status, panel);

  rotation ??= {
    start: performance.now(),
    first: Math.floor(Math.random() * copy.examples.length),
  };
  const { start, first } = rotation;
  let timer: number | undefined;
  const update = () => {
    if (!container.isConnected) return;
    const elapsed = performance.now() - start;
    const index = (first + Math.floor(elapsed / TIP_INTERVAL_MS)) % copy.examples.length;
    example.textContent = copy.examples[index]!;
    timer = window.setTimeout(update, TIP_INTERVAL_MS - (elapsed % TIP_INTERVAL_MS));
  };
  update();
  return () => window.clearTimeout(timer);
}
