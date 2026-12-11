/** Appends a persona's instructions to a provider's own (FORK.md case persona-runtime-instructions). */
export const agentPersonaPromptSuffix = (persona: string | undefined): string =>
  persona === undefined ? "" : `\n\n${persona}`;

/** Without the T3 MCP server there are no standing instructions, but a persona still rides the prompt. */
export const personaWithoutT3Mcp = (
  input: {
    readonly prompt: string;
    readonly orchestrationDelivered: boolean;
    readonly agentPersonaInstructions?: string | undefined;
  },
  prepend: (prompt: string, instructions: string) => string,
): string =>
  input.orchestrationDelivered || input.agentPersonaInstructions === undefined
    ? input.prompt
    : prepend(input.prompt, input.agentPersonaInstructions);
