import { assert, describe, it } from "@effect/vitest";

import { resolveThreadVaultPolicyFromRow } from "./vaultRuntimePolicy.ts";

describe("resolveThreadVaultPolicyFromRow", () => {
  it("clamps plan mode and all read-only persona authority policies, never ordinary approval-required threads", () => {
    const supervised = resolveThreadVaultPolicyFromRow({
      projectId: "p1",
      payloadJson: JSON.stringify({
        title: "Interactive",
        runtimeMode: "approval-required",
        interactionMode: "default",
      }),
    });
    assert.isFalse(supervised.readOnlySandbox);
    assert.isFalse(supervised.allowLocalRootPath);

    const plan = resolveThreadVaultPolicyFromRow({
      projectId: "p1",
      payloadJson: JSON.stringify({
        title: "Planner",
        runtimeMode: "full-access",
        interactionMode: "plan",
      }),
    });
    assert.isTrue(plan.readOnlySandbox);
    assert.isFalse(plan.allowLocalRootPath);

    for (const authorityPolicy of ["read-only", "critic-review", "diagnostic", "publish-only"]) {
      const clamped = resolveThreadVaultPolicyFromRow({
        projectId: "p1",
        payloadJson: JSON.stringify({
          title: authorityPolicy,
          runtimeMode: "full-access",
          interactionMode: "default",
          agentPersonaAssignment: {
            authorityPolicy,
            resolvedDriver: "claudeAgent",
          },
        }),
      });
      assert.isTrue(clamped.readOnlySandbox, `${authorityPolicy} must clamp to read-only`);
      assert.isFalse(clamped.allowLocalRootPath);
    }
  });

  it("respects runtimeModeOverride and fails closed on unknown or driver-unenforced persona policies", () => {
    const overridden = resolveThreadVaultPolicyFromRow({
      projectId: "p1",
      payloadJson: JSON.stringify({
        runtimeMode: "full-access",
        interactionMode: "default",
        agentPersonaAssignment: {
          authorityPolicy: "read-only",
          resolvedDriver: "claudeAgent",
          runtimeModeOverride: "full-access",
        },
      }),
    });
    assert.isFalse(overridden.readOnlySandbox);
    assert.isTrue(overridden.allowLocalRootPath);

    const unknownPolicy = resolveThreadVaultPolicyFromRow({
      projectId: "p1",
      payloadJson: JSON.stringify({
        runtimeMode: "full-access",
        interactionMode: "default",
        agentPersonaAssignment: {
          authorityPolicy: "future-policy-v99",
          resolvedDriver: "claudeAgent",
        },
      }),
    });
    assert.isTrue(unknownPolicy.readOnlySandbox);

    const workspaceWrite = resolveThreadVaultPolicyFromRow({
      projectId: "p1",
      payloadJson: JSON.stringify({
        runtimeMode: "auto-accept-edits",
        interactionMode: "default",
        agentPersonaAssignment: {
          authorityPolicy: "workspace-write",
          resolvedDriver: "codex",
        },
      }),
    });
    assert.isFalse(workspaceWrite.readOnlySandbox);
    // workspaceWrite is sandboxed, so rootPath stays withheld.
    assert.isFalse(workspaceWrite.allowLocalRootPath);
  });

  it("marks provider-native subagents as followsParentSession while excluding side chats", () => {
    const subagent = resolveThreadVaultPolicyFromRow({
      projectId: "p1",
      payloadJson: JSON.stringify({
        runtimeMode: "full-access",
        lineage: { relationshipToParent: "subagent" },
      }),
    });
    assert.isTrue(subagent.followsParentSession);

    const sideChat = resolveThreadVaultPolicyFromRow({
      projectId: "p1",
      payloadJson: JSON.stringify({
        runtimeMode: "full-access",
        lineage: { relationshipToParent: "subagent", sideChat: true },
      }),
    });
    assert.isFalse(sideChat.followsParentSession);
  });
});
