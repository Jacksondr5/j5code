import type { SelectProviderOptionDescriptor } from "../model.ts";
import type { ServerProviderModel } from "../server.ts";

/**
 * The select option that carries a model's reasoning level. Providers name it differently:
 * Codex and Grok `reasoningEffort`, Claude and Cursor `effort` or `reasoning`, OpenCode
 * `variant`, Pi `thinking`, Antigravity `thought_level` or `thinking_level`.
 */
export function agentPersonaReasoningDescriptor(
  model: Pick<ServerProviderModel, "capabilities"> | undefined,
): SelectProviderOptionDescriptor | undefined {
  for (const descriptor of model?.capabilities?.optionDescriptors ?? []) {
    if (descriptor.type === "select" && isAgentPersonaReasoningOptionId(descriptor.id))
      return descriptor;
  }
  return undefined;
}
export const AGENT_PERSONA_REASONING_OPTION_IDS = [
  "reasoningEffort",
  "effort",
  "reasoning",
  "variant",
  "thinking",
  "thought_level",
  "thinking_level",
] as const;
const reasoningOptionIds = new Set<string>(AGENT_PERSONA_REASONING_OPTION_IDS);
export const isAgentPersonaReasoningOptionId = (id: string) => reasoningOptionIds.has(id);
