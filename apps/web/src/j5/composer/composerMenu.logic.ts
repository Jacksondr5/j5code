import { applyAgentMentionSelection } from "@t3tools/client-runtime/j5/agent-mentions";
import { playbookSelectionText } from "@t3tools/client-runtime/j5/playbooks";

import type { ComposerCommandItem } from "../../components/chat/ComposerCommandMenu";

type PromptReplacement = (
  rangeStart: number,
  rangeEnd: number,
  replacement: string,
  options: { readonly expectedText: string },
) => boolean;

/**
 * Applies a J5 menu item: a playbook, a saved agent, or `/playbook`. `null` means the item is
 * upstream's; otherwise whether the prompt changed, which clears the menu highlight.
 */
export function applyJ5MenuItem(
  item: ComposerCommandItem,
  trigger: { readonly rangeStart: number; readonly rangeEnd: number },
  snapshot: { readonly value: string },
  apply: PromptReplacement,
): boolean | null {
  const text = snapshot.value;
  const expectedText = text.slice(trigger.rangeStart, trigger.rangeEnd);
  if (item.type === "playbook") {
    apply(trigger.rangeStart, trigger.rangeEnd, playbookSelectionText(text, trigger, item.name), {
      expectedText,
    });
    return true;
  }
  if (item.type === "agent") return applyAgentMentionSelection(item, trigger, text, apply);
  if (item.type === "slash-command" && item.command === "playbook") {
    apply(trigger.rangeStart, trigger.rangeEnd, "/playbook ", { expectedText });
    return true;
  }
  return null;
}
