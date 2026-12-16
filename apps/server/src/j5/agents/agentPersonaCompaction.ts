import type { Options } from "@anthropic-ai/claude-agent-sdk";
import {
  type ClaudeSettings,
  type OrchestrationV2AgentPersonaAssignment,
  type ProviderInstanceId,
  resolvePersonaIdleCompaction,
  type ServerSettings,
} from "@t3tools/contracts";

type Dialog = NonNullable<Options["onUserDialog"]>;
export type ClaudePersonaDialog = (
  compaction: ReturnType<typeof claudePersonaCompaction>,
  ...args: Parameters<Dialog>
) => ReturnType<Dialog>;

export function claudePersonaCompaction(
  {
    instanceId,
    settings,
  }: { readonly instanceId: ProviderInstanceId; readonly settings: ClaudeSettings },
  assignment: OrchestrationV2AgentPersonaAssignment | undefined,
  policyKey: string,
) {
  const overrides =
    assignment?.resolvedModelSelection.instanceId === instanceId
      ? assignment.claudeCompaction
      : undefined;
  const effective =
    overrides === undefined
      ? settings
      : {
          ...settings,
          autoCompactWindow: overrides.autoCompactWindow ?? settings.autoCompactWindow,
          idleCompaction: overrides.idleCompaction ?? settings.idleCompaction,
        };
  return {
    settings: effective,
    policyKey: overrides === undefined ? policyKey : JSON.stringify([policyKey, overrides]),
    idle: (current: ServerSettings) =>
      resolvePersonaIdleCompaction(current, instanceId, assignment),
  };
}
