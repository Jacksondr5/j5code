export const MCP_APP_DISPLAYS = ["inline", "collapsed", "off"] as const;
export type McpAppDisplay = (typeof MCP_APP_DISPLAYS)[number];

export function readMcpAppDisplay(raw: string | null): McpAppDisplay {
  return MCP_APP_DISPLAYS.find((value) => value === raw) ?? "inline";
}
