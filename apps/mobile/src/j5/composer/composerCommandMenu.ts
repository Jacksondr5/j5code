import {
  isPlaybookSlashCommandVisible,
  playbookMenuItems,
  playbookSelectionText,
} from "@t3tools/client-runtime/j5/playbooks";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { ComposerTrigger } from "@t3tools/shared/composerTrigger";
import { agentMentionReplacement } from "@t3tools/shared/j5/agentMention";
import { msg, useGT } from "gt-react-native";

import type { ComposerCommandItem } from "../../features/threads/ComposerCommandPopover";
import type { MessageResolver } from "../../i18n/messages";
import { useEnvironmentQuery } from "../../state/query";
import { useAgentMentionPicker } from "../agents/useAgentMentionPicker";
import { j5Environment } from "../state";

/** Where the composer's `/playbook` list reads its library: the thread's project. */
export interface J5ComposerMenuScope {
  readonly projectId: ProjectId | null;
  readonly threadId?: ThreadId | null;
}

/** `/playbook` leads upstream's built-in slash commands, at the start of a message only (FORK.md case 49). */
export function j5BuiltInSlashCommands(
  query: string,
  atMessageStart: boolean,
  resolve: MessageResolver,
): ComposerCommandItem[] {
  return "playbook".includes(query) && isPlaybookSlashCommandVisible("playbook", atMessageStart)
    ? [
        {
          id: "cmd:playbook",
          type: "slash-command",
          command: "playbook",
          label: "/playbook",
          description: resolve(msg("Start a playbook in this thread")),
        },
      ]
    : [];
}

/** The text a saved-agent or playbook row inserts; null for upstream's own rows. */
export function j5ComposerItemReplacement(
  draftMessage: string,
  trigger: Pick<ComposerTrigger, "rangeStart" | "rangeEnd">,
  item: ComposerCommandItem,
): string | null {
  if (item.type === "agent") return agentMentionReplacement(item.personaId);
  if (item.type === "playbook") return playbookSelectionText(draftMessage, trigger, item.name);
  return null;
}

/**
 * J5's rows in upstream's composer menu: the `@persona:` and `/playbook ` menus are J5's own
 * (`items`), and a bare `@` lists saved agents above upstream's mentions (`mentionItems`).
 * `isLoading` and `error` cover J5's menus and are false and null for upstream's.
 */
export function useJ5ComposerCommandMenu(input: {
  readonly environmentId: EnvironmentId | null;
  readonly scope: J5ComposerMenuScope | undefined;
  readonly provider: string | undefined;
  readonly trigger: ComposerTrigger | null;
  readonly draftMessage: string;
}) {
  const { environmentId, trigger } = input;
  const projectId = input.scope?.projectId ?? null;
  const threadId = input.scope?.threadId ?? null;
  const gt = useGT();
  const playbookQuery = useEnvironmentQuery(
    trigger?.kind === "slash-playbook" && environmentId && projectId
      ? j5Environment.playbookLibrary({
          environmentId,
          input: { projectId, ...(threadId ? { threadId } : {}) },
        })
      : null,
  );
  const agentPicker = useAgentMentionPicker(environmentId, input.provider, trigger);
  return {
    items:
      trigger?.kind === "agent"
        ? agentPicker.items
        : trigger?.kind === "slash-playbook"
          ? playbookMenuItems(playbookQuery.data?.playbooks ?? [], trigger, input.draftMessage)
          : null,
    mentionItems: agentPicker.items,
    isLoading:
      (trigger?.kind === "slash-playbook" && playbookQuery.isPending) ||
      (trigger?.kind === "agent" && agentPicker.isPending),
    error:
      trigger?.kind === "slash-playbook"
        ? environmentId && projectId
          ? playbookQuery.error
          : gt("Choose a project to see its playbooks.")
        : null,
  };
}
