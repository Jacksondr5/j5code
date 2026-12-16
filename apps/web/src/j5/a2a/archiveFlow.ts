import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import * as Shared from "@t3tools/client-runtime/j5/archiveFlow";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react";
import { createElement, type ReactNode } from "react";

import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import {
  readConfirmDialogState,
  requestConfirmDialog,
  type ConfirmDialogState,
} from "../../confirmDialog";
import { useStableCallback } from "../../hooks/useStableCallback";
import { m } from "../../i18n/messages";
import { readLocalApi } from "../../localApi";
import { readArchivePreflight, type ArchivePreflight } from "./archiveFlowClient";
import { ArchiveWarningContent } from "./ArchiveWarningContent";

export { needsArchiveWarning } from "@t3tools/client-runtime/j5/archiveFlow";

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

export interface ArchiveThreadOutcome {
  readonly archived: boolean;
  /** True only when this archive's own confirmation dialog is still in its closing phase. */
  readonly ownDialogClosing: boolean;
}

/** Runs `archiveWithPreflight`, standard confirmation dialogs, and error toasts. */
export async function archiveThreadWithPreflight(input: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
  readonly confirmThreadArchive: boolean;
  readonly archiveThread: (
    target: ScopedThreadRef,
    opts?: { readonly onArchived?: () => void },
  ) => Promise<AsyncResult.AsyncResult<unknown, unknown>>;
}): Promise<ArchiveThreadOutcome> {
  let didArchive = false;
  let ownClosingDialog: ConfirmDialogState | null = null;
  const captureConfirm = async (ask: () => Promise<boolean> | undefined): Promise<boolean> => {
    const confirmed = await settlePromise(() => ask() ?? Promise.resolve(false));
    if (confirmed._tag !== "Success" || !confirmed.value) return false;
    // `respondToConfirmDialog` publishes a fresh `"closing"` state per confirmation, so object
    // identity distinguishes this archive's closing dialog from any unrelated dialog opened later.
    const current = readConfirmDialogState();
    if (current.status === "closing") ownClosingDialog = current;
    return true;
  };
  const result = await archiveWithPreflight({
    threadRef: input.threadRef,
    threadTitle: input.threadTitle,
    confirm: ({ message, content, confirmLabel }) =>
      captureConfirm(() =>
        requestConfirmDialog(message, { variant: "destructive" }, { content, confirmLabel }),
      ),
    ...(input.confirmThreadArchive
      ? {
          confirmCleanArchive: () => {
            const prompt = m(msg('Archive thread "{title}"?', { title: input.threadTitle }));
            const api = readLocalApi();
            return captureConfirm(() =>
              api ? api.dialogs.confirm(prompt) : requestConfirmDialog(prompt),
            );
          },
        }
      : {}),
    archive: () =>
      input.archiveThread(input.threadRef, {
        onArchived: () => {
          didArchive = true;
        },
      }),
  });
  if (result === undefined) return { archived: false, ownDialogClosing: false };
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: didArchive
          ? m(msg("Thread archived, but navigation failed"))
          : m(msg("Failed to archive thread")),
        description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
      }),
    );
  }
  return {
    archived: didArchive,
    ownDialogClosing: ownClosingDialog !== null && readConfirmDialogState() === ownClosingDialog,
  };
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

export function useArchiveSpawnedChild(
  archiveThread: Parameters<typeof archiveThreadWithPreflight>[0]["archiveThread"],
  confirmThreadArchive: boolean,
) {
  return useStableCallback((threadRef: ScopedThreadRef, threadTitle: string) =>
    archiveThreadWithPreflight({ threadRef, threadTitle, confirmThreadArchive, archiveThread }),
  );
}
