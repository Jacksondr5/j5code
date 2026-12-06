import {
  AGENT_PERSONA_DRIFT_MESSAGE,
  agentPersonaDrift,
  presentAgentPersonaAssignment,
} from "@t3tools/client-runtime/j5/agent-personas";
import type {
  EnvironmentId,
  OrchestrationV2AgentPersonaAssignment,
  ThreadId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { BotIcon, TriangleAlertIcon, XIcon } from "lucide-react";

import { ComposerControl, ComposerControlIcon } from "../../components/chat/ComposerControl";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useEnvironmentQuery } from "../../state/query";
import { AgentHandoffChip } from "./AgentHandoffChip";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";

/**
 * A persona's identity in the composer. On a draft it replaces the model and mode controls and
 * shows the model the persona would start on; on a started thread it sits beside the model picker.
 */
export function AgentPersonaAssignmentControl(props: {
  readonly assignment: OrchestrationV2AgentPersonaAssignment;
  /** When known, the current library is compared with the launch snapshot to show drift. */
  readonly environmentId?: EnvironmentId;
  /** Present only for an unsent draft, where the choice can still be undone. */
  readonly onClear?: () => void;
  /** The server thread this control belongs to; enables the handoff artifact status. */
  readonly threadId?: ThreadId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const presentation = presentAgentPersonaAssignment(props.assignment, messages);
  const catalog = useEnvironmentQuery(
    props.environmentId === undefined
      ? null
      : agentPersonaEnvironment.catalog({ environmentId: props.environmentId, input: {} }),
  );
  const drift = agentPersonaDrift(props.assignment, catalog.data);

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <ComposerControl
              type="button"
              disabled
              aria-label={gt("Agent persona: {persona}", { persona: presentation.personaLabel })}
            />
          }
        >
          <ComposerControlIcon icon={BotIcon} opticalSize="large" />
          {presentation.personaLabel}
        </TooltipTrigger>
        <TooltipPopup side="top" className="max-w-72">
          {props.threadId === undefined
            ? presentation.switchNote === null
              ? gt("Runs with this persona's instructions and access.")
              : gt("Runs with this persona's instructions and access. {note}", {
                  note: presentation.switchNote,
                })
            : presentation.switchNote === null
              ? gt("Runs on {route}.", { route: presentation.routeLabel })
              : gt("Runs on {route}. {note}", {
                  route: presentation.routeLabel,
                  note: presentation.switchNote,
                })}
        </TooltipPopup>
      </Tooltip>
      {props.threadId === undefined ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <ComposerControl
                type="button"
                disabled
                aria-label={gt("Assigned model: {route}", { route: presentation.routeLabel })}
                className="max-w-64 overflow-hidden text-ellipsis whitespace-nowrap"
              />
            }
          >
            {presentation.routeLabel}
          </TooltipTrigger>
          <TooltipPopup side="top">
            <T>The persona's first available model. You can switch it once the task starts.</T>
          </TooltipPopup>
        </Tooltip>
      ) : null}
      {props.onClear ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <ComposerControl
                type="button"
                aria-label={gt("Remove persona")}
                onClick={props.onClear}
              />
            }
          >
            <ComposerControlIcon icon={XIcon} />
          </TooltipTrigger>
          <TooltipPopup side="top">
            <T>Start as a regular task instead.</T>
          </TooltipPopup>
        </Tooltip>
      ) : null}
      {props.threadId !== undefined && props.environmentId !== undefined ? (
        <AgentHandoffChip
          environmentId={props.environmentId}
          threadId={props.threadId}
          className="inline-flex items-center"
        />
      ) : null}
      {drift === "changed" ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <ComposerControl
                type="button"
                disabled
                aria-label={gt("Persona definition changed since launch")}
                className="text-warning-foreground"
              />
            }
          >
            <ComposerControlIcon icon={TriangleAlertIcon} />
            <T context="adjective, the persona's definition changed since launch">Changed</T>
          </TooltipTrigger>
          <TooltipPopup side="top" className="max-w-72">
            {messages(AGENT_PERSONA_DRIFT_MESSAGE)}
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </>
  );
}
