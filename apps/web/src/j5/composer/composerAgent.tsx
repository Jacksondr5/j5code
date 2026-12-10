import { composerModelSelectionForThread } from "@t3tools/client-runtime/j5/agentPersonas";
import type {
  EnvironmentId,
  ModelSelection,
  OrchestrationV2AgentPersonaAssignment,
  ProviderInstanceId,
  ScopedThreadRef,
} from "@t3tools/contracts";

import type { ComposerThreadTarget } from "../../composerDraftStore";
import { AgentDraftPicker } from "../agents/AgentDraftPicker";
import { AgentPersonaAssignmentControl } from "../agents/AgentPersonaAssignmentControl";
import {
  composerProviderCandidates,
  usePersonaRouteToFollow,
} from "../agents/personaComposerSelection";
import { useDraftAgentAssignment } from "../agents/useDraftAgentAssignment";

/**
 * The chat composer's saved agent (case 49): a draft's picked persona or a thread's assignment
 * leads the provider pick and the model sent, and replaces or joins the controls bar.
 */
export function useJ5ComposerAgent(input: {
  readonly routeThreadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly isDraft: boolean;
  readonly assignment: OrchestrationV2AgentPersonaAssignment | undefined;
  readonly draftTarget: ComposerThreadTarget;
}) {
  const { assignment, environmentId } = input;
  const draftAgent = useDraftAgentAssignment(input.routeThreadRef, environmentId, input.isDraft);
  const followed = usePersonaRouteToFollow(assignment, input.draftTarget);
  const routeAssignment = followed ?? draftAgent.assignment ?? undefined;
  const draftPersona = assignment ? null : draftAgent.assignment;
  return {
    /** A saved agent's route picks the provider. */
    providerCandidates: (candidates: ReadonlyArray<ProviderInstanceId | null | undefined>) =>
      composerProviderCandidates(routeAssignment, candidates),
    /** A persona thread sends its current model until a person picks another. */
    modelSelection: (selection: ModelSelection) =>
      composerModelSelectionForThread(followed, selection),
    /**
     * A draft with a picked agent drops the access control from upstream's context strip
     * (`BranchToolbar`'s `trailing`).
     */
    hasDraftAgent: draftAgent.assignment !== null,
    /** A draft with a picked persona shows it in place of the controls bar. */
    draftPersonaControl: draftPersona ? (
      <AgentPersonaAssignmentControl
        assignment={draftPersona}
        environmentId={environmentId}
        onClear={draftAgent.clear}
      />
    ) : null,
    controlsBarProps: (collapsed: boolean) => ({
      draftAgentPicker: assignment ? (
        <AgentPersonaAssignmentControl
          assignment={assignment}
          environmentId={environmentId}
          threadId={input.routeThreadRef.threadId}
        />
      ) : draftAgent.enabled ? (
        <AgentDraftPicker
          environmentId={environmentId}
          draftKey={draftAgent.draftKey}
          size={collapsed ? "xs" : "sm"}
        />
      ) : null,
      modelOnly: assignment !== undefined,
    }),
  };
}
