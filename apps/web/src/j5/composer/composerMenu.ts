import {
  isPlaybookSlashCommandVisible,
  playbookMenuItems,
} from "@t3tools/client-runtime/j5/playbooks";
import type { EnvironmentId, ProjectId, ProviderDriverKind, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import type { ComposerTrigger } from "../../composer-logic";
import type { ComposerCommandItem } from "../../components/chat/ComposerCommandMenu";
import { useEnvironmentQuery } from "~/state/query";
import { useAgentMentionPicker } from "../agents/useAgentMentionPicker";
import { j5Environment } from "../state";

type SlashCommandItem = Extract<ComposerCommandItem, { type: "slash-command" }>;

/** What the composer passes for J5's menu entries; a caller that passes none gets no playbooks. */
export interface J5ComposerMenuOptions {
  readonly prompt: string;
  readonly playbookProjectId: ProjectId | null;
  readonly isServerThread: boolean;
}

/**
 * J5's composer menu entries (cases 45 and 49, D18): the `/playbook` picker and saved-agent
 * mentions. `items` answers a trigger J5 owns outright; the rest are spliced into upstream's lists.
 */
export function useJ5ComposerMenu(
  input: Partial<J5ComposerMenuOptions> & {
    readonly composerTrigger: ComposerTrigger | null;
    readonly environmentId: EnvironmentId;
    readonly selectedProvider: ProviderDriverKind;
    readonly activeThreadId: ThreadId | null;
  },
) {
  const gt = useGT();
  const { composerTrigger, environmentId, activeThreadId } = input;
  const { prompt = "", playbookProjectId = null, isServerThread = false } = input;
  const kind = composerTrigger?.kind ?? null;
  const playbookQuery = useEnvironmentQuery(
    kind === "slash-playbook" && playbookProjectId
      ? j5Environment.playbookLibrary({
          environmentId,
          input: {
            projectId: playbookProjectId,
            ...(isServerThread && activeThreadId ? { threadId: activeThreadId } : {}),
          },
        })
      : null,
  );
  const agentPicker = useAgentMentionPicker(environmentId, input.selectedProvider, composerTrigger);

  const items: ComposerCommandItem[] | null =
    composerTrigger?.kind === "agent"
      ? agentPicker.items
      : composerTrigger?.kind === "slash-playbook"
        ? playbookMenuItems(playbookQuery.data?.playbooks ?? [], composerTrigger, prompt)
        : null;
  // Order (J5 decision): saved agents, then threads, then files. Personas whose id or name
  // starts with the typed text lead; threads only surface for a typed query so `@` alone
  // stays a file/agent picker, and a title match outranks a fuzzy path hit.
  const pathLeadItems = agentPicker.items;
  const playbookSlashItem: SlashCommandItem = {
    id: "slash:playbook",
    type: "slash-command",
    command: "playbook",
    label: "/playbook",
    description: gt("Start a playbook in this thread"),
  };
  const slashCommandItems: SlashCommandItem[] =
    composerTrigger?.kind === "slash-command" &&
    isPlaybookSlashCommandVisible(playbookSlashItem.command, composerTrigger.rangeStart === 0)
      ? [playbookSlashItem]
      : [];
  const isLoading =
    (kind === "agent" && agentPicker.isPending) ||
    (kind === "slash-playbook" && playbookQuery.isPending);
  const emptyState =
    kind === "slash-playbook"
      ? playbookProjectId
        ? (playbookQuery.error ?? gt("No matching playbooks."))
        : gt("Choose a project to see its playbooks.")
      : kind === "agent"
        ? (agentPicker.error ?? gt("No available personas found."))
        : null;
  return { items, pathLeadItems, slashCommandItems, isLoading, emptyState };
}
