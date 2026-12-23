import { resolveLocale } from "@t3tools/client-runtime/locales";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./i18n/locales";
import { readBootLanguages, showBootError } from "./lib/bootError";
import { mountBootTips } from "./lib/mountBootTips";

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
void import("./main").then(({ startup }) => startup).catch(showBootError);

const tips = document.getElementById("boot-tips");
if (tips) {
  const { savedLanguage, preferredLanguages } = readBootLanguages(window.desktopBridge);
  const locale = resolveLocale(
    savedLanguage ?? "system",
    preferredLanguages,
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );
  mountBootTips(tips, locale);
}
