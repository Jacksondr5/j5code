import type { CrewProposalSeatRuntime } from "@t3tools/contracts/j5";
import { mFallback, msg } from "gt-react-native";

import { RUNTIME_MODE_CHOICES } from "../../features/threads/thread-settings-options";
import { m, type MessageResolver } from "../../i18n/messages";

/**
 * The seat's access in the UI language, as web's `seatAccessLabel` gives it. The server writes it
 * in English: upstream's runtime-mode label, or a persona's "Read only" or "Repository write"; any
 * other word is shown as sent.
 */
export function seatAccessLabel(
  runtime: Pick<CrewProposalSeatRuntime, "access" | "runtimeMode">,
  resolve: MessageResolver = m,
): string {
  const known = [
    RUNTIME_MODE_CHOICES.find((choice) => choice.mode === runtime.runtimeMode)?.label,
    msg("Read only"),
    msg("Repository write", {
      $context: "a Crew seat's persona access: it may change the repository",
    }),
  ].find((label) => label !== undefined && mFallback(label) === runtime.access);
  return known === undefined ? runtime.access : resolve(known);
}
