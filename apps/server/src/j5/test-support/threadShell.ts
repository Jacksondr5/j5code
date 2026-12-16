import {
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const AT = DateTime.makeUnsafe("2026-11-29T12:00:00.000Z");

/** An agent's thread as its server's shell shows it, with its latest run in `status`. */
export const agentThreadShell = (
  threadId: ThreadId,
  status: OrchestrationV2ThreadShell["status"],
): OrchestrationV2ThreadShell => ({
  id: threadId,
  projectId: ProjectId.make("project:mac-app"),
  title: "sitter",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
  forkedFrom: null,
  createdBy: "agent",
  creationSource: "mcp",
  activeRunId: null,
  latestRunId: RunId.make("run:1"),
  status,
  pendingRuntimeRequest: null,
  latestVisibleMessage: null,
  latestUserMessageAt: null,
  hasActionableProposedPlan: false,
  itemCount: 0,
  visibleItemCount: 0,
  createdAt: AT,
  updatedAt: AT,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
});
