import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Shared from "@t3tools/client-runtime/j5/archive-flow";
import { msg } from "gt-react";
import { createElement, type ReactNode } from "react";

import { toastManager } from "../../components/ui/toast";
import { requestConfirmDialog } from "../../confirmDialog";
import { m } from "../../i18n/messages";
import { readArchivePreflight, type ArchivePreflight } from "./archiveFlowClient";
import { ArchiveWarningContent } from "./ArchiveWarningContent";

export { needsArchiveWarning } from "@t3tools/client-runtime/j5/archive-flow";

export interface ArchiveWarningConfirmation {
  readonly message: string;
  readonly content: ReactNode;
  readonly confirmLabel: string;
}

const toConfirmation = (warning: Shared.ArchiveWarning): ArchiveWarningConfirmation => ({
  message: warning.title,
  confirmLabel: warning.confirmLabel,
  content:
    warning.payload === null
      ? null
      : createElement(ArchiveWarningContent, { payload: warning.payload }),
});

export const formatArchiveWarning = (input: {
  readonly threadTitle: string;
  readonly preflight: ArchivePreflight;
}): ArchiveWarningConfirmation => toConfirmation(Shared.buildArchiveWarning(input, m));

export function archiveWithPreflight<Result>(input: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
  readonly confirm: (confirmation: ArchiveWarningConfirmation) => Promise<boolean>;
  /** Preserves the existing plain archive preference when no J5 warning is warranted. */
  readonly confirmCleanArchive?: () => Promise<boolean>;
  readonly archive: () => Promise<Result>;
}): Promise<Result | undefined> {
  return Shared.archiveWithPreflight({
    threadTitle: input.threadTitle,
    readPreflight: () => readArchivePreflight(input.threadRef),
    refuseCrewSeat: (crewSeat) =>
      toastManager.add({
        type: "warning",
        title: m(
          msg("{thread} is seat {seat} of Crew {crew}", {
            thread: input.threadTitle,
            seat: crewSeat.seat,
            crew: crewSeat.crewName,
          }),
        ),
        description: m(
          msg(
            "Crew members are never archived one by one. Retire the whole Crew with Archive crew on the Fleet page, or message the member instead.",
          ),
        ),
      }),
    confirm: (warning) => input.confirm(toConfirmation(warning)),
    ...(input.confirmCleanArchive ? { confirmCleanArchive: input.confirmCleanArchive } : {}),
    archive: input.archive,
    resolve: m,
  });
}

/**
 * The per-thread archive preflight for a menu's archive door (case 21), run before the door's own
 * confirmation: a Crew seat is `refused` with a toast, consequential facts are `confirmed` or
 * `refused` through J5's warning, and anything else is `clean`, left to the door's confirmation.
 */
export async function archiveGate(
  threadRef: ScopedThreadRef,
  threadTitle: string,
): Promise<"refused" | "confirmed" | "clean"> {
  let clean = false;
  const passed = await archiveWithPreflight({
    threadRef,
    threadTitle,
    confirm: ({ message, content, confirmLabel }) =>
      Promise.resolve()
        .then(
          () =>
            requestConfirmDialog(message, { variant: "destructive" }, { content, confirmLabel }) ??
            false,
        )
        .catch(() => false),
    confirmCleanArchive: async () => {
      clean = true;
      return true;
    },
    archive: async () => true,
  });
  return passed === undefined ? "refused" : clean ? "clean" : "confirmed";
}
