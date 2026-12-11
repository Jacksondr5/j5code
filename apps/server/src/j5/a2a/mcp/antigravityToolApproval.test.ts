import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as EffectAcpSchema from "effect-acp/compat";

import { makeAntigravityAcpAdapterFlavor } from "../../../orchestration-v2/Adapters/AntigravityAdapterV2.ts";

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

const policy = (runtimeMode: "approval-required" | "auto" | "auto-accept-edits" | "full-access") =>
  ({ runtimeMode, interactionMode: "default", cwd: "/workspace" }) as const;

it("allows native t3-code calls to the J5 tools Claude and Codex pre-approve for the mode", () => {
  for (const mode of ["approval-required", "auto", "auto-accept-edits"] as const) {
    for (const tool of ["j5_send_message", "j5_playbook_start", "j5_clear_own_ask"])
      assert.equal(disposition(policy(mode), native(tool)), "allow", `${mode} ${tool}`);
    // Full-access-only tools keep upstream's verdict below Full access.
    assert.equal(disposition(policy(mode), native("j5_spawn_agent")), "ask", mode);
  }
  assert.equal(
    disposition(policy("auto-accept-edits"), request({ title: "Run mcp_t3-code_j5_send_message" })),
    "allow",
  );
});

it("keeps upstream's prompt for unlisted tools, other servers and fallbacks", () => {
  const mode = policy("auto-accept-edits");
  for (const [label, call] of [
    ["unlisted t3-code tool", native("preview_open")],
    ["other server", native("j5_send_message", "t3-code-evil")],
    ["other server, same tool", native("j5_send_message", "other")],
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
    assert.equal(disposition(mode, call), "ask", label);
});
