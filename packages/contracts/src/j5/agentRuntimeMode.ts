import type { RuntimeMode } from "../providerPolicy.ts";

/**
 * Whether a J5 agent on this harness would lose J5's tools in this mode. Cursor's SDK refuses MCP
 * calls when its sandbox is on and its Auto-review is off, which is what Auto-accept edits sends.
 */
export const refusesJ5Tools = (driver: string, runtimeMode: RuntimeMode): boolean =>
  driver === "cursor" && runtimeMode === "auto-accept-edits";

export const J5_TOOLS_REFUSED =
  "Cursor can't use J5's tools in Auto-accept edits, so J5 won't start a Cursor agent in that mode.";
