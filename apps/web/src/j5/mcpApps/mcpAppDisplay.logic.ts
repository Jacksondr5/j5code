import type { McpAppDisplay } from "@t3tools/client-runtime/j5/mcp-app-display";

/** Off drops the app's entry before rows are built, so the tool rows around it group as if it never came. */
export function visibleTimelineEntries<Entry extends { readonly kind: string }>(
  entries: Entry[],
  display: McpAppDisplay,
): Entry[] {
  if (display !== "off" || !entries.some((entry) => entry.kind === "mcp-app")) return entries;
  return entries.filter((entry) => entry.kind !== "mcp-app");
}
