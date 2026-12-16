import { useAtomValue } from "@effect/atom-react";
import { ownerAskAction } from "@t3tools/client-runtime/j5/inbox";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { randomUUID } from "../../lib/utils";
import { j5Environment } from "../state";
import {
  allowPersonaBlock,
  allowPersonaOnce,
  declinePersona,
  savePersonaDraft,
  type HumanInboxItem,
} from "./humanInboxClient";
import { notifyHumanInboxChanged } from "./humanInboxRefresh";
import { usePersonaBlock } from "./personaBlock";
import { failureText } from "@t3tools/client-runtime/j5/sharing";
import { serverLabel } from "../serverLabel";
import { m } from "../../i18n/messages";

type Item = Pick<
  HumanInboxItem,
  "exchangeId" | "escalation" | "escalationElsewhere" | "personaDraft"
>;
type Choice = "take" | "decline";

/**
 * The answer to an ask that carries a server record: "Allow this once" or "Don't allow" for a
 * blocked persona, shown to anyone who may operate (the server checks they write to the asking
 * thread), or "Save persona" for an agent's persona draft, shown only to an Owner.
 */
export function OwnerAskAction(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Item;
  readonly disabled: boolean;
  readonly size: "sm" | "default";
  /** Beyond the read-change feed, which brings the answered ask to every open view. */
  readonly onDone?: () => void;
}) {
  const { environmentId, item } = props;
  const messages = useMessages();
  const mayAllow = useAtomValue(j5Environment.allowPersonaOnce.permissionAtom(environmentId));
  const maySave = useAtomValue(j5Environment.savePersonaDraft.permissionAtom(environmentId));
  const [pending, setPending] = useState<Choice | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A retry after a lost reply reuses its request id, so it cannot answer twice; the other
  // button gets a fresh one, so it never replays the first's answer.
  const request = useRef<{ readonly choice: Choice; readonly id: string } | null>(null);
  const elsewhere = item.escalationElsewhere;
  const action = ownerAskAction(item, messages, usePersonaBlock(elsewhere));
  if (action === null || !(action.kind === "allow-once" ? mayAllow : maySave)) return null;
  const decline = action.kind === "allow-once" ? action.decline : null;

  const run = async (choice: Choice) => {
    const clientRequestId = request.current?.choice === choice ? request.current.id : randomUUID();
    request.current = { choice, id: clientRequestId };
    setPending(choice);
    setError(null);
    // The server a failure names: the one holding the block while it is being allowed.
    let failing = environmentId;
    try {
      const input = { exchangeId: item.exchangeId, clientRequestId };
      // The machine that holds the block allows it first; the ask here only tells the agent.
      if (choice === "take" && elsewhere !== undefined) {
        failing = elsewhere.environmentId;
        await allowPersonaBlock(elsewhere.environmentId, { escalationId: elsewhere.escalationId });
        failing = environmentId;
      }
      await (action.kind === "save-persona"
        ? savePersonaDraft(environmentId, input)
        : choice === "decline"
          ? declinePersona(environmentId, input)
          : allowPersonaOnce(environmentId, input));
      request.current = null;
      notifyHumanInboxChanged(environmentId);
      props.onDone?.();
    } catch (cause) {
      const failed = choice === "decline" && decline !== null ? decline.failed : action.failed;
      setError(failureText(cause, serverLabel(failing), failed, m));
    }
    setPending(null);
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error === null ? null : (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {decline === null ? null : (
        <Button
          disabled={props.disabled || pending !== null}
          onClick={() => void run("decline")}
          size={props.size}
          title={decline.detail}
          type="button"
          variant="outline"
        >
          {pending === "decline" ? decline.pendingLabel : decline.label}
        </Button>
      )}
      {action.unavailable === null ? null : (
        <p className="text-sm text-muted-foreground">{action.unavailable}</p>
      )}
      <Button
        disabled={props.disabled || pending !== null || action.unavailable !== null}
        onClick={() => void run("take")}
        size={props.size}
        title={action.detail}
        type="button"
        variant="outline"
      >
        {pending === "take" ? action.pendingLabel : action.label}
      </Button>
    </div>
  );
}
