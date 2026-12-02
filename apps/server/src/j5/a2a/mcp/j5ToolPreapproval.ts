import type { RuntimeMode } from "@t3tools/contracts";

/** The policy fields every adapter can supply, including ACP's `AcpRuntimePolicy`. */
export interface J5RuntimePolicy {
  readonly runtimeMode: RuntimeMode;
  readonly approvalPolicy?: unknown;
  readonly sandboxPolicy?: unknown;
}

/** Definition writes have their own server-side policy check, unlike progress-only tools. */
const J5_DEFINITION_WRITE_TOOLS: ReadonlyArray<string> = ["j5_playbook_save"];

/** Read-only Memory Vault tools pre-approved in read-only sandboxes (Memory Vaults AC22). */
export const J5_VAULT_READ_TOOLS: ReadonlyArray<string> = [
  "j5_vault_list",
  "j5_vault_search",
  "j5_vault_read",
  "j5_vault_validate",
];

/**
 * Mutating Memory Vault tools: pre-approved on Codex only under non-interactive policies whose
 * sandbox is not `readOnly`, and excluded from `J5_CLAUDE_MCP_ALLOWED_TOOLS` (Memory Vaults AC22).
 */
export const J5_VAULT_WRITE_TOOLS: ReadonlyArray<string> = ["j5_vault_write"];

/**
 * The t3-code tools Codex and Claude pre-approve, so the roster gate stays the only human step:
 * J5 verbs, `t3_thread_interrupt`, `j5_write_artifact`, read-only Memory Vault tools, and Subagent verbs.
 */
export const J5_PREAPPROVED_TOOLS: ReadonlyArray<string> = [
  ...J5_DEFINITION_WRITE_TOOLS,
  ...J5_VAULT_READ_TOOLS,
  "j5_send_message",
  "j5_list_participants",
  "j5_spawn_agent",
  "j5_list_personas",
  "j5_read_persona",
  // Writes only a draft; saving it takes an Owner's button on the ask.
  "j5_propose_persona",
  "j5_propose_crew",
  "j5_request_crew_member",
  // Files a brief or Playbook step asks for are written by the seat into application storage.
  "j5_write_artifact",
  // Provider-native Subagents: the one way a Crew member gets more hands.
  "delegate_task",
  "task_status",
  "task_cancel",
  "t3_thread_interrupt",
  "j5_stop_crew",
  "j5_archive_crew",
  "j5_clear_own_ask",
  "j5_playbook_list",
  "j5_playbook_read",
  "j5_playbook_start",
  "j5_playbook_current",
  "j5_playbook_next",
  "j5_playbook_back",
  "j5_playbook_reselect",
  "j5_playbook_complete",
  "j5_playbook_cancel",
];

/**
 * Interactive modes pre-approve routine communication, owner-thread playbook progress, and Crew
 * staffing. A roster waits for the person unless the project's Crew approval is automatic, and
 * `j5_request_crew_member` adds a member directly, so a Supervised Captain can start a Full-access
 * custom member without review (Jackson accepted that, 2026-10-31).
 */
export const J5_COORDINATION_TOOLS: ReadonlyArray<string> = [
  "j5_send_message",
  "j5_clear_own_ask",
  "j5_propose_persona",
  "j5_propose_crew",
  "j5_request_crew_member",
  "j5_playbook_start",
  "j5_playbook_next",
  "j5_playbook_back",
  "j5_playbook_reselect",
  "j5_playbook_complete",
  "j5_playbook_cancel",
];

/** True when an explicit platform sandbox policy constrains the thread to read-only. */
const j5SandboxPolicyIsReadOnly = (runtimePolicy: J5RuntimePolicy | undefined): boolean => {
  const sandbox = runtimePolicy?.sandboxPolicy;
  return (
    typeof sandbox === "object" &&
    sandbox !== null &&
    "type" in sandbox &&
    (sandbox as { readonly type?: unknown }).type === "readOnly"
  );
};

/** Full access without a policy counts as `never`; upstream's granular Codex policy asks nothing. */
export const j5ApprovalPolicyIsNever = (runtimePolicy: J5RuntimePolicy | undefined): boolean =>
  runtimePolicy !== undefined &&
  (runtimePolicy.approvalPolicy === undefined
    ? runtimePolicy.runtimeMode === "full-access"
    : runtimePolicy.approvalPolicy === "never");

/** The bare t3-code tool names a harness should pre-approve for this runtime policy. */
export const j5PreapprovedTools = (
  runtimePolicy: J5RuntimePolicy | undefined,
): ReadonlyArray<string> =>
  j5ApprovalPolicyIsNever(runtimePolicy) ? J5_PREAPPROVED_TOOLS : J5_COORDINATION_TOOLS;

/**
 * Codex-specific pre-approval list: adds `j5_vault_write` only when the approval policy is `never`
 * AND the sandbox is not `readOnly` (covers full-access and saved `workspaceWrite` personas while
 * keeping interactive Codex prompting and blocking `readOnly` personas).
 */
export const j5CodexPreapprovedTools = (
  runtimePolicy: J5RuntimePolicy | undefined,
): ReadonlyArray<string> => {
  if (!j5ApprovalPolicyIsNever(runtimePolicy)) return J5_COORDINATION_TOOLS;
  return j5SandboxPolicyIsReadOnly(runtimePolicy)
    ? J5_PREAPPROVED_TOOLS
    : [...J5_PREAPPROVED_TOOLS, ...J5_VAULT_WRITE_TOOLS];
};

/** The `mcp__<server>__<tool>` name Claude-style harnesses match against. */
export const j5T3McpToolName = (name: string): string => `mcp__t3-code__${name}`;
