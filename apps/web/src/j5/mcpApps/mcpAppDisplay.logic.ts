export const MCP_APP_DISPLAYS = ["inline", "collapsed", "off"] as const;
export type McpAppDisplay = (typeof MCP_APP_DISPLAYS)[number];

export function readMcpAppDisplay(raw: string | null): McpAppDisplay {
  return MCP_APP_DISPLAYS.find((value) => value === raw) ?? "inline";
}

/** Off drops the app's entry before rows are built, so the tool rows around it group as if it never came. */
export function visibleTimelineEntries<Entry extends { readonly kind: string }>(
  entries: Entry[],
  display: McpAppDisplay,
): Entry[] {
  if (display !== "off" || !entries.some((entry) => entry.kind === "mcp-app")) return entries;
  return entries.filter((entry) => entry.kind !== "mcp-app");
}
