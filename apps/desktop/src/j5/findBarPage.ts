import { msg } from "gt-i18n";

import { activeUiLocale, m } from "../i18n/messages.ts";
import type { FindMatches } from "./findBarProtocol.ts";

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** The count beside the field, in the UI language; the page only shows it. */
export const findMatchesLabel = (matches: FindMatches | null): string =>
  matches === null
    ? ""
    : matches.total === 0
      ? m(msg("No results", { $context: "find in page" }))
      : m(
          msg("{active} of {total}", {
            active: String(matches.active),
            total: String(matches.total),
            $context: "find in page match position",
          }),
        );

// Colors follow the app's default light and dark tokens; the window's theme setting drives
// prefers-color-scheme through nativeTheme.themeSource. Built for each UI language.
export const findBarHtml =
  () => `<!doctype html><html lang="${escapeHtml(activeUiLocale())}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(m(msg("Find", { $context: "noun, the find bar's title" })))}</title><style>
:root { color-scheme: light dark; --bg: #fff; --text: #18181b; --muted: #71717a; --line: #e4e4e7; --hover: #f4f4f5; --ring: #4f46e5; }
@media (prefers-color-scheme: dark) { :root { --bg: #111; --text: #f5f5f5; --muted: #a3a3a3; --line: #ffffff24; --hover: #ffffff14; --ring: #6d7cff; } }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
body { font: 13px/18px system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text); }
form { display: flex; align-items: center; gap: 6px; height: 100%; padding: 0 4px 0 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
form:focus-within { border-color: var(--ring); }
input { flex: 1; min-width: 0; padding: 0; border: 0; outline: 0; background: transparent; font: inherit; color: inherit; }
output { flex: none; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
button { flex: none; display: grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font: 16px/1 inherit; cursor: pointer; }
button:hover { background: var(--hover); color: var(--text); }
button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
</style></head><body><form role="search">
<input id="query" type="text" aria-label="${escapeHtml(m(msg("Find in page")))}" placeholder="${escapeHtml(m(msg("Find", { $context: "find bar field placeholder" })))}" spellcheck="false" autocomplete="off">
<output id="count" aria-live="polite"></output>
<button id="close" type="button" aria-label="${escapeHtml(m(msg("Close find")))}">×</button>
</form></body></html>`;
