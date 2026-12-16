import { J5_PREAPPROVED_TOOLS, j5T3McpToolName } from "./j5ToolPreapproval.ts";

/**
 * Claude's read-only pre-approvals: the shared J5 set plus J5's read-only artifact tools. Read-only
 * personas run in `dontAsk`, which silently denies anything not allowed; the handlers enforce
 * persona permissions. tools.test.ts checks this list.
 */
export const J5_CLAUDE_MCP_ALLOWED_TOOLS: ReadonlyArray<string> = [
  ...J5_PREAPPROVED_TOOLS,
  "j5_list_artifacts",
  "j5_read_artifact",
].map(j5T3McpToolName);
