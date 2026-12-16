import { useAtomValue } from "@effect/atom-react";
import {
  blockElsewhereRecord,
  personaBlockRead,
  type PersonaBlockRead,
} from "@t3tools/client-runtime/j5/inbox";
import type { AgentPersonaEscalationElsewhere } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";

import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { j5Environment } from "../state";
import { J5RecordPanel } from "./J5RecordPanel";

const NOT_PERMITTED = Atom.make(false);

/** A block another machine holds, read there with the person's own access, as on web. */
export function usePersonaBlock(
  elsewhere: AgentPersonaEscalationElsewhere | undefined,
): PersonaBlockRead {
  const host = elsewhere?.environmentId ?? null;
  const connected = useEnvironmentPresentation(host).presentation?.connection.phase === "connected";
  const permitted = useAtomValue(
    host === null ? NOT_PERMITTED : j5Environment.allowPersonaBlock.permissionAtom(host),
  );
  const query = useEnvironmentQuery(
    elsewhere === undefined || !connected
      ? null
      : j5Environment.personaBlock({
          environmentId: elsewhere.environmentId,
          input: { escalationId: elsewhere.escalationId },
        }),
  );
  return personaBlockRead({
    connected,
    permitted,
    data: query.data,
    failed: query.error !== null,
  });
}

/** That machine's own record of the block, or why it can't be shown here. */
export function PersonaBlockPanel(props: { readonly elsewhere: AgentPersonaEscalationElsewhere }) {
  const messages = useMessages();
  const read = usePersonaBlock(props.elsewhere);
  return <J5RecordPanel text={blockElsewhereRecord(props.elsewhere, read, messages)} />;
}
