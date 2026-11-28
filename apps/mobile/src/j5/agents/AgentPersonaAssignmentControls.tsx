import {
  AGENT_PERSONA_DRIFT_MESSAGE,
  agentPersonaDrift,
  presentAgentHandoff,
  presentAgentPersonaAssignment,
} from "@t3tools/client-runtime/j5/agent-personas";
import type {
  EnvironmentId,
  OrchestrationV2AgentPersonaAssignment,
  ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";

import { View } from "react-native";

import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { useEnvironmentQuery } from "../../state/query";
import { clearDraftAgent } from "./agentDraftState";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";

/**
 * Replaces the model control for a persona thread with the persona's name alone, muted like the
 * branch picker. On a started thread, pressing it switches the model; screen readers hear the route.
 */
export function AgentPersonaAssignmentControls(props: {
  readonly assignment: OrchestrationV2AgentPersonaAssignment;
  /** When known, the current library is compared with the launch snapshot to show drift. */
  readonly environmentId?: EnvironmentId;
  /** The unsent draft's composer key, where the choice can still be undone. */
  readonly draftKey?: string;
  /** The server thread this control belongs to; enables the handoff artifact status. */
  readonly threadId?: ThreadId;
  /** The one-line composer: only the persona and its remove action, as upstream shows only the model icon. */
  readonly compact?: boolean;
  /** A started thread's model can be switched: opens the thread's settings, as upstream's model control does. */
  readonly onPressModel?: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const presentation = presentAgentPersonaAssignment(props.assignment, resolve);
  const label = { persona: presentation.personaLabel, route: presentation.routeLabel };
  const handoffs = useEnvironmentQuery(
    props.environmentId === undefined || props.threadId === undefined
      ? null
      : // Environment-wide and shared with every other handoff reader; rows from older runs only.
        agentPersonaEnvironment.handoffs({ environmentId: props.environmentId, input: {} }),
  );
  const handoff = handoffs.data?.handoffs.find((entry) => entry.threadId === props.threadId);
  const handoffPresentation = handoff === undefined ? null : presentAgentHandoff(handoff, resolve);
  const catalog = useEnvironmentQuery(
    props.environmentId === undefined
      ? null
      : agentPersonaEnvironment.catalog({ environmentId: props.environmentId, input: {} }),
  );
  const drift = agentPersonaDrift(props.assignment, catalog.data);
  const draftKey = props.draftKey;
  const compact = props.compact === true;
  return (
    // A row that shrinks: the composer gives the model slot what is left beside Send.
    <View className="min-w-0 shrink flex-row items-center">
      <View className="min-w-0 shrink">
        <ComposerInlineControl
          accessibilityLabel={
            presentation.switchNote === null
              ? gt("Persona: {persona}, {route}", label)
              : gt("Persona: {persona}, {route}. {switchNote}", {
                  ...label,
                  switchNote: presentation.switchNote,
                })
          }
          {...(props.onPressModel === undefined
            ? {}
            : { accessibilityHint: gt("Switch this worker's model") })}
          icon="person.crop.circle"
          label={presentation.personaLabel}
          maxWidth={200}
          showChevron={false}
          static={props.onPressModel === undefined}
          {...(props.onPressModel === undefined ? {} : { onPress: props.onPressModel })}
        />
      </View>
      {draftKey !== undefined ? (
        <ComposerInlineControl
          accessibilityLabel={gt("Remove persona")}
          accessibilityHint={gt("Start as a regular task instead")}
          icon="xmark"
          label=""
          maxWidth={44}
          showChevron={false}
          onPress={() => clearDraftAgent(draftKey)}
        />
      ) : null}
      {!compact && handoffPresentation ? (
        <ComposerInlineControl
          accessibilityLabel={gt("Handoff artifact: {status}", {
            status: handoffPresentation.label,
          })}
          accessibilityHint={handoffPresentation.detail}
          icon={handoffPresentation.tone === "success" ? "doc.text" : "exclamationmark.triangle"}
          label={handoffPresentation.label}
          maxWidth={200}
          showChevron={false}
          static
        />
      ) : null}
      {!compact && drift === "changed" ? (
        <ComposerInlineControl
          accessibilityLabel={gt("Persona definition changed since launch")}
          accessibilityHint={resolve(AGENT_PERSONA_DRIFT_MESSAGE)}
          icon="exclamationmark.triangle"
          label={gt("Changed", {
            $context: "persona definition changed since the thread launched",
          })}
          maxWidth={120}
          showChevron={false}
          static
        />
      ) : null}
    </View>
  );
}
