import type { AcpPermissionDisposition } from "@t3tools/provider-acp/server/clientPolicy";
import type * as EffectAcpSchema from "effect-acp/compat";

import { j5PreapprovedTools, type J5RuntimePolicy } from "./j5ToolPreapproval.ts";

// agy 1.5.8+ titles a native MCP call's prompt "Run mcp_<server>_<tool>?" and sends no MCP marker
// in `_meta` (1.5.25). Its shell and `call_mcp_tool` fallbacks are execute calls and keep prompting.
const ANTIGRAVITY_T3_MCP_PROMPT_TITLE = /^Run mcp_t3-code_(?<tool>[A-Za-z0-9_]+)\??$/;

const isPreapprovedNativeCall = (
  policy: J5RuntimePolicy,
  { toolCall }: EffectAcpSchema.RequestPermissionRequest,
): boolean => {
  if (toolCall.kind != null && toolCall.kind !== "other") return false;
  const tool = ANTIGRAVITY_T3_MCP_PROMPT_TITLE.exec(toolCall.title ?? "")?.groups?.tool;
  return tool !== undefined && j5PreapprovedTools(policy).includes(tool);
};

/** Allows the t3-code tools Claude and Codex pre-approve for this policy; the rest keep `disposition`. */
export const withJ5AntigravityToolApproval =
  <Policy extends J5RuntimePolicy>(
    disposition: (
      policy: Policy,
      request: EffectAcpSchema.RequestPermissionRequest,
    ) => AcpPermissionDisposition,
  ) =>
  (policy: Policy, request: EffectAcpSchema.RequestPermissionRequest): AcpPermissionDisposition =>
    isPreapprovedNativeCall(policy, request) ? "allow" : disposition(policy, request);
