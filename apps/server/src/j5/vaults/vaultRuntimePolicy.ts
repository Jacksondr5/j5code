import {
  isAgentPersonaAuthorityPolicy,
  type AgentPersonaReportedAuthorityPolicy,
  type ProjectId,
} from "@t3tools/contracts";

import {
  providerCanEnforceAgentPersonaAuthority,
  translateAgentPersonaProviderPolicy,
} from "../agents/agentPersonaProviderPolicy.ts";

export interface ThreadVaultPolicySnapshot {
  readonly projectId: ProjectId | null;
  readonly title: string | null;
  readonly followsParentSession: boolean;
  /** True when `RuntimePolicyV2` applies a `readOnly` sandbox or `interactionMode === "plan"`. */
  readonly readOnlySandbox: boolean;
  /** True only for local non-sandboxed `full-access` sessions (allows returning `rootPath` on `j5_vault_list`). */
  readonly allowLocalRootPath: boolean;
}

interface ThreadPayloadShape {
  readonly title?: unknown;
  readonly runtimeMode?: unknown;
  readonly interactionMode?: unknown;
  readonly lineage?: {
    readonly relationshipToParent?: unknown;
    readonly sideChat?: unknown;
  };
  readonly agentPersonaAssignment?: {
    readonly authorityPolicy?: unknown;
    readonly resolvedDriver?: unknown;
    readonly runtimeModeOverride?: unknown;
  };
}

/**
 * Pure single-source-of-truth policy reader for Memory Vaults, shared across MCP handlers,
 * WebSocket RPCs, and the turn preamble so UI, `<j5_memory_vault_context>`, and `j5_vault_write`
 * always agree on read-only clamping and `rootPath` eligibility.
 */
export function resolveThreadVaultPolicyFromRow(input: {
  readonly projectId: string | null;
  readonly payloadJson: string | null;
}): ThreadVaultPolicySnapshot {
  const projectId =
    input.projectId !== null && input.projectId.length > 0 ? (input.projectId as ProjectId) : null;
  if (input.payloadJson === null) {
    return {
      projectId,
      title: null,
      followsParentSession: false,
      readOnlySandbox: false,
      allowLocalRootPath: false,
    };
  }

  let payload: ThreadPayloadShape;
  try {
    payload = JSON.parse(input.payloadJson) as ThreadPayloadShape;
  } catch {
    // Malformed thread payload fails closed to read-only.
    return {
      projectId,
      title: null,
      followsParentSession: false,
      readOnlySandbox: true,
      allowLocalRootPath: false,
    };
  }

  const title =
    typeof payload.title === "string" && payload.title.trim().length > 0
      ? payload.title.trim()
      : null;
  const followsParentSession =
    payload.lineage?.relationshipToParent === "subagent" && payload.lineage?.sideChat !== true;
  const interactionMode =
    typeof payload.interactionMode === "string" ? payload.interactionMode : "default";
  const threadRuntimeMode =
    typeof payload.runtimeMode === "string" ? payload.runtimeMode : "approval-required";

  let sandboxType: "readOnly" | "workspaceWrite" | undefined;
  let effectiveRuntimeMode = threadRuntimeMode;

  const assignment = payload.agentPersonaAssignment;
  if (assignment !== undefined && assignment !== null && typeof assignment === "object") {
    const override =
      typeof assignment.runtimeModeOverride === "string"
        ? assignment.runtimeModeOverride
        : undefined;
    const authorityPolicy =
      typeof assignment.authorityPolicy === "string"
        ? (assignment.authorityPolicy as AgentPersonaReportedAuthorityPolicy)
        : undefined;
    const resolvedDriver =
      typeof assignment.resolvedDriver === "string" ? assignment.resolvedDriver : undefined;

    if (override !== undefined) {
      effectiveRuntimeMode = override;
    } else if (
      authorityPolicy === undefined ||
      resolvedDriver === undefined ||
      !isAgentPersonaAuthorityPolicy(authorityPolicy) ||
      !providerCanEnforceAgentPersonaAuthority(resolvedDriver, authorityPolicy)
    ) {
      // Unknown or unenforceable persona policy fails closed to read-only.
      sandboxType = "readOnly";
      effectiveRuntimeMode = "approval-required";
    } else {
      const translated = translateAgentPersonaProviderPolicy(authorityPolicy, resolvedDriver);
      effectiveRuntimeMode = translated.runtimeMode;
      if ("sandboxPolicy" in translated) {
        sandboxType = translated.sandboxPolicy.type;
      }
    }
  }

  const readOnlySandbox = sandboxType === "readOnly" || interactionMode === "plan";
  const allowLocalRootPath =
    !readOnlySandbox && sandboxType === undefined && effectiveRuntimeMode === "full-access";

  return {
    projectId,
    title,
    followsParentSession,
    readOnlySandbox,
    allowLocalRootPath,
  };
}
