import { useAtomValue } from "@effect/atom-react";
import { ownerAskAction } from "@t3tools/client-runtime/j5/inbox";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import type { HumanInboxItem } from "@t3tools/contracts/j5";
import { useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { j5Environment } from "../state";
import { inboxCountQueryAtom, readInboxSources } from "./inboxSources";
import { usePersonaBlock } from "./personaBlock";
import { refusalWords } from "@t3tools/client-runtime/j5/sharing";
import { m } from "../../i18n/messages";
import { serverLabel } from "../serverLabel";

type Choice = "take" | "decline";

/**
 * The answers to an ask that carries a server record, as on web: "Don't allow" and "Allow this
 * once" for a blocked persona launch, or "Save persona" for an agent's persona draft (an Owner's).
 * Null unless this connection may take them; a typed reply answers the ask but grants or saves
 * nothing.
 */
export function useOwnerAskAction(
  environmentId: EnvironmentId,
  item: Pick<HumanInboxItem, "exchangeId" | "escalation" | "escalationElsewhere" | "personaDraft">,
) {
  const messages = useMessages();
  const mayAllow = useAtomValue(j5Environment.allowPersonaOnce.permissionAtom(environmentId));
  const maySave = useAtomValue(j5Environment.savePersonaDraft.permissionAtom(environmentId));
  const allowOnce = useAtomCommand(j5Environment.allowPersonaOnce, { reportFailure: false });
  const allowBlock = useAtomCommand(j5Environment.allowPersonaBlock, { reportFailure: false });
  const declinePersona = useAtomCommand(j5Environment.declinePersona, { reportFailure: false });
  const savePersona = useAtomCommand(j5Environment.savePersonaDraft, { reportFailure: false });
  const [pending, setPending] = useState<Choice | null>(null);
  // A retry after a lost reply reuses its request id, so it cannot answer twice; the other
  // button gets a fresh one, so it never replays the first's answer.
  const request = useRef<{ readonly choice: Choice; readonly id: string } | null>(null);
  const elsewhere = item.escalationElsewhere;
  const action = ownerAskAction(item, messages, usePersonaBlock(elsewhere));
  if (action === null || !(action.kind === "allow-once" ? mayAllow : maySave)) return null;
  const decline = action.kind === "allow-once" ? action.decline : null;

  const run = async (choice: Choice) => {
    const clientRequestId = request.current?.choice === choice ? request.current.id : uuidv4();
    request.current = { choice, id: clientRequestId };
    setPending(choice);
    const input = { exchangeId: item.exchangeId, clientRequestId };
    // The machine that holds the block allows it first; the ask here only tells the agent.
    const allowed =
      choice === "take" && elsewhere !== undefined
        ? await allowBlock({
            environmentId: elsewhere.environmentId,
            input: { escalationId: elsewhere.escalationId },
          })
        : null;
    const result =
      allowed?._tag === "Failure"
        ? allowed
        : action.kind === "save-persona"
          ? await savePersona({ environmentId, input })
          : choice === "decline"
            ? await declinePersona({ environmentId, input })
            : await allowOnce({ environmentId, input });
    if (result._tag === "Success") {
      request.current = null;
      appAtomRegistry.refresh(inboxCountQueryAtom(environmentId));
      await readInboxSources();
    } else {
      const cause = squashAtomCommandFailure(result);
      const failed = choice === "decline" && decline !== null ? decline.failed : action.failed;
      Dialog.alert(
        failed,
        refusalWords(
          cause,
          // The server that failed: the one holding the block, when allowing it did.
          serverLabel(
            allowed?._tag === "Failure" && elsewhere !== undefined
              ? elsewhere.environmentId
              : environmentId,
          ),
          m,
        ) ?? (cause instanceof Error ? cause.message : undefined),
      );
    }
    setPending(null);
  };

  const buttons = [
    ...(decline === null
      ? []
      : [
          {
            key: "decline",
            label: decline.label,
            detail: decline.detail,
            loading: pending === "decline",
            disabled: false,
            run: () => run("decline"),
          },
        ]),
    {
      key: "take",
      label: action.label,
      detail: action.detail,
      loading: pending === "take",
      disabled: action.unavailable !== null,
      run: () => run("take"),
    },
  ];
  return { pending: pending !== null, unavailable: action.unavailable, buttons };
}
