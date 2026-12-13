import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as EffectAcpSchema from "effect-acp/compat";

import { makeAntigravityAcpAdapterFlavor } from "../../../orchestration-v2/Adapters/AntigravityAdapterV2.ts";
import { antigravityPermissionDisposition } from "../../../provider/acp/AntigravityAcpSupport.ts";
import { J5_ANTIGRAVITY_READ_ONLY_TOOLS } from "./antigravityToolApproval.ts";
import { J5_PREAPPROVED_TOOLS, j5PreapprovedTools } from "./j5ToolPreapproval.ts";
import {
  J5_APPROVAL_POLICY_MATRIX,
  J5_NEVER_PREAPPROVED_TOOLS,
} from "./j5ToolPreapproval.testkit.ts";

const disposition = makeAntigravityAcpAdapterFlavor({
  instanceId: ProviderInstanceId.make("antigravity-j5-test"),
  random: undefined as never,
  fileSystem: undefined as never,
  path: undefined as never,
  host: undefined as never,
  selfInvocation: undefined as never,
  makeRuntime: () => Effect.die("not spawned in this test"),
  withProcess: (_stop, task) => task,
  defaultModel: Effect.undefined,
}).permissionDisposition!;

const request = (
  toolCall: Omit<EffectAcpSchema.ToolCallUpdate, "toolCallId">,
): EffectAcpSchema.RequestPermissionRequest => ({
  sessionId: "session-1",
  options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
  toolCall: { toolCallId: "call-1", ...toolCall },
});

const native = (tool: string, server = "t3-code") =>
  request({ title: `Run mcp_${server}_${tool}?`, kind: "other" });

const policies = J5_APPROVAL_POLICY_MATRIX.flatMap(({ label, policy }) =>
  policy === undefined
    ? []
    : [{ label, policy: { ...policy, interactionMode: "default" as const, cwd: "/workspace" } }],
);

it("allows exactly J5's list for the policy plus its read-only tools, else keeps upstream's verdict", () => {
  for (const { label, policy } of policies) {
    const allowed = new Set([...j5PreapprovedTools(policy), ...J5_ANTIGRAVITY_READ_ONLY_TOOLS]);
    for (const tool of allowed) assert.equal(disposition(policy, native(tool)), "allow", label);
    for (const tool of [...J5_NEVER_PREAPPROVED_TOOLS, ...J5_PREAPPROVED_TOOLS])
      if (!allowed.has(tool))
        assert.equal(
          disposition(policy, native(tool)),
          antigravityPermissionDisposition(policy, native(tool)),
          `${label} ${tool}`,
        );
  }
});

it("allows J5's tools where upstream's read-only sandbox denies them", () => {
  const policy = {
    runtimeMode: "auto-accept-edits",
    interactionMode: "default",
    cwd: "/workspace",
    sandboxPolicy: { type: "readOnly" },
  } as const;
  assert.equal(antigravityPermissionDisposition(policy, native("j5_send_message")), "deny");
  assert.equal(disposition(policy, native("j5_send_message")), "allow");
  const unrestricted = { ...policy, sandboxPolicy: undefined };
  const never = { ...policy, approvalPolicy: "never" };
  for (const tool of ["delegate_task", "task_status", "task_cancel", "t3_thread_interrupt"]) {
    assert.equal(disposition(policy, native(tool)), "deny", tool);
    assert.equal(disposition(unrestricted, native(tool)), "allow", tool);
    assert.equal(antigravityPermissionDisposition(never, native(tool)), "deny", tool);
    assert.equal(disposition(never, native(tool)), "allow", tool);
  }
  assert.equal(disposition(never, native("t3_thread_read")), "deny");
  assert.equal(disposition(unrestricted, native("t3_thread_read")), "allow");
});

it("keeps upstream's verdict for other servers and fallbacks", () => {
  const policy = policies.find(({ label }) => label === "auto-accept-edits")!.policy;
  for (const [label, call] of [
    ["other server", native("j5_send_message", "t3-code-evil")],
    ["underscore server", native("j5_send_message", "t3-code_evil")],
    ["execute kind", request({ title: "Run mcp_t3-code_j5_send_message?", kind: "execute" })],
    [
      "shell fallback",
      request({
        title: "Run command",
        kind: "execute",
        rawInput: { command: "j5 acp-mcp-call j5_send_message '{}'" },
      }),
    ],
    [
      "call_mcp_tool proxy",
      request({
        title: "MCP Tool j5_send_message",
        kind: "execute",
        rawInput: { ServerName: "t3-code", ToolName: "j5_send_message", Arguments: {} },
      }),
    ],
  ] as const)
    assert.equal(disposition(policy, call), "ask", label);
  // A permission prompt's title may end without agy's question mark.
  assert.equal(disposition(policy, request({ title: "Run mcp_t3-code_j5_send_message" })), "allow");
});
