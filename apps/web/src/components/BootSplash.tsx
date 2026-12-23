import { useGT, useLocale } from "gt-react";
import { mountBootTips } from "../lib/mountBootTips";

/**
 * UpComputer: the boot splash from `index.html`, by the same ids so its inline
 * styles apply. React replaces it on mount; showing it again while startup
 * decides what to render keeps the window on one splash instead of the splash,
 * an empty page, then the app.
 */
export function BootSplash() {
  const gt = useGT();
  const locale = useLocale();
  return (
    <div id="boot-shell">
      <div id="boot-shell-card" aria-label={gt("Botvis splash screen")}>
        <img id="boot-shell-logo" src="/icon-192x192.png" alt="Botvis" />
        <span aria-hidden="true">Botvis</span>
        <div id="boot-tips" ref={(node) => (node ? mountBootTips(node, locale) : undefined)} />
      </div>
    </div>
  );
}
