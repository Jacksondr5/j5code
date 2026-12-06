import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";

/** Explain how a completed skill change reaches an already-running agent. */
export function skillChangeFeedback(message: string, resolve: MessageResolver = m): string {
  return resolve(
    msg(
      "{message} For running agents, use “Restart agent session” in the command palette to pick up these changes.",
      { message },
    ),
  );
}
