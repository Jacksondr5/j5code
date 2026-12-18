import {
  PlaybookDiscovery,
  PlaybookError,
  PlaybookReadResponse,
  PlaybookStepResponse,
  PlaybookSaveRequest,
  PlaybookReviseRequest,
  PlaybookSaveResponse,
} from "@t3tools/contracts/j5";
import { isAgentPersonaAuthorityPolicy, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpSchema, Tool } from "effect/ai";
import {
  hiddenFromOutsideClients,
  McpInvocationContext,
  requireThreadScope,
} from "../../mcp/McpInvocationContext.ts";
import { actsAsThreadCaller, readsAsThreadCaller, spawnAndBrief } from "../a2a/mcp/outsideAgent.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../../project/ProjectService.ts";
import { PlaybookCrewRelay } from "./PlaybookCrewRelay.ts";
import { PlaybookStore, playbookError, type PlaybookMutation } from "./PlaybookStore.ts";
import { mapAgentPersonaPolicy } from "../agents/agentPersonas.ts";
import { turnMessage } from "./turnMessage.ts";
import { readCaller } from "../../mcp/threadAccess.ts";
import { playbookWorkspaceRoot } from "./workspace.ts";

const Text = Schema.String.check(Schema.isNonEmpty());
const Mutation = Schema.Struct({ runId: Text, client_request_id: Text });
const Movement = Schema.Struct({
  ...Mutation.fields,
  expectedStepId: Text,
  assignee: Schema.optional(Text),
});
const Next = Schema.Struct({
  ...Movement.fields,
  summary: Schema.optionalKey(Text.check(Schema.isMaxLength(8000))),
});
const Finish = Schema.Struct({
  ...Mutation.fields,
  expectedStepId: Text,
  summary: Schema.optionalKey(Text.check(Schema.isMaxLength(8000))),
});
const Start = Schema.Struct({
  name: Text,
  client_request_id: Text,
  assignee: Schema.optional(Text),
});
const Current = Schema.Struct({ runId: Schema.optional(Text) });
const Read = Schema.Struct({ name: Text });
// McpToolAccess reads the calling thread before each tool, hence ThreadManagementService.
const dependencies = [
  McpInvocationContext,
  ThreadManagementService,
  PlaybookStore,
  PlaybookCrewRelay,
];
const workspaceDependencies = [...dependencies, ProjectService];
/** A playbook's own refusal, or McpToolAccess's refusal of a caller that is not a live thread. */
const Failure = Schema.Union([PlaybookError, OrchestratorMcpFailure]);
const common = {
  success: PlaybookStepResponse,
  failure: Failure,
  failureMode: "return" as const,
  dependencies,
};
const mutationDescription = " Reuse client_request_id only to retry this exact call.";

export const playbookTools = [
  Tool.make("j5_playbook_save", {
    description:
      "Save playbook YAML to the environment library, only after an Owner approves the full draft in a new chat turn. If owner_required, leave the draft in chat for an Owner. Library edits pass expectedDigest from j5_playbook_read. A team-folder override hides later team updates until removed: warn so, then pass overrideFolder: true after approval. Workspace-only playbooks are edited in .j5/playbooks instead.",
    parameters: PlaybookSaveRequest,
    success: PlaybookSaveResponse,
    failure: Failure,
    failureMode: "return",
    dependencies,
  }).annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_list", {
    description:
      "List playbooks in this environment's libraries and your workspace, with errors for invalid ones and warnings about required personas.",
    success: PlaybookDiscovery,
    failure: Failure,
    failureMode: "return",
    dependencies: workspaceDependencies,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_read", {
    description:
      "Read a playbook's steps, required personas, source, warnings and edit digest. Does not start a run.",
    parameters: Read,
    success: PlaybookReadResponse,
    failure: Failure,
    failureMode: "return",
    dependencies: workspaceDependencies,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_start", {
    ...common,
    dependencies: workspaceDependencies,
    parameters: Start,
    description:
      "Start a named playbook in your own thread; you own the run and only you advance it. assignee is the participant ID of an eligible Peer Agent you spawned or Crew member you captain, to hand it the first step; a delegate_task child can't hold one. Omit it to hold the step yourself. Check requiredPersonas and personaRequestStatus, and resolve blocked delivery with j5_playbook_assign." +
      mutationDescription,
  }).annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_current", {
    ...common,
    parameters: Current,
    description:
      "Get your run's current prompt, holder, delivery status and progress without moving. Omit runId for your active or latest run, such as after compaction.",
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_next", {
    ...common,
    parameters: Next,
    description:
      "Advance one step and get its prompt. expectedStepId must be your current step; assignee hands the new step on as in j5_playbook_assign, or omit it to hold it. A required checkpoint needs a summary; approval_pending means stop and wait for a person. At the last step, use j5_playbook_complete." +
      mutationDescription,
  }).annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_back", {
    ...common,
    parameters: Movement,
    description:
      "Move back one step and get its prompt; work and file edits stay. expectedStepId must be your current step; assignee as in j5_playbook_next." +
      mutationDescription,
  }).annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_assign", {
    ...common,
    parameters: Movement,
    description:
      "Hand the current step to an eligible assignee participant ID (a Peer Agent you spawned or Crew member you captain, not a delegate_task child), or omit assignee to take it back, such as to staff a blocked step or replace a pending hand-off." +
      mutationDescription,
  }).annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_revise", {
    ...common,
    parameters: PlaybookReviseRequest,
    description:
      "Replace your active run's steps after the user asked for it (basis asked) or approved your proposal (basis approved); the reusable playbook is unchanged. Keep the current step's ID if it remains, or name its replacement with stepId. A replaced current step goes to assignee, or to you when omitted; an edited one keeps its holder unless its required persona changes, then pass a matching assignee." +
      mutationDescription,
  }).annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_complete", {
    ...common,
    parameters: Finish,
    description:
      "Complete the run once every required outcome and checkpoint is satisfied. A required checkpoint needs a summary and refuses with approval_pending until a person approves. Then report the result, verification and remaining limitations." +
      mutationDescription,
  }).annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
  Tool.make("j5_playbook_cancel", {
    ...common,
    parameters: Mutation,
    description:
      "Cancel your run and request Stop on its current holder if another agent holds it. Stop other agents you assigned with t3_thread_interrupt (stop: true) or task_cancel, and report any the platform could not stop." +
      mutationDescription,
  }).annotate(McpSchema.EnabledWhen, hiddenFromOutsideClients),
] as const;

const ownerScope = Effect.gen(function* () {
  const scope = yield* McpInvocationContext;
  if (!scope.capabilities.has("orchestration"))
    return yield* playbookError(
      "capability_denied",
      "This credential does not grant orchestration access.",
    );
  // Every playbook tool is declared to need a calling thread, which owns the run.
  return (yield* requireThreadScope(scope, "A playbook tool")).thread.threadId;
});
const workspace = Effect.gen(function* () {
  const owner = yield* ownerScope;
  return { owner, root: yield* playbookWorkspaceRoot(owner) };
});

const mutate = Effect.fn("PlaybookMcp.mutate")(function* (input: PlaybookMutation) {
  return yield* (yield* PlaybookCrewRelay).mutate(yield* ownerScope, input);
});

/** A run belongs to a calling thread, so an outside agent is told to start one that runs it. */
const runsPlaybook = <P, A, E, R>(handle: (params: P) => Effect.Effect<A, E, R>) =>
  actsAsThreadCaller("A playbook tool", spawnAndBrief("run the playbook"), handle);

/** Playbooks are read from the calling thread's workspace, and a run is read by its owner. */
const readsPlaybooks = <P, A, E, R>(handle: (params: P) => Effect.Effect<A, E, R>) =>
  readsAsThreadCaller(
    "A playbook tool",
    spawnAndBrief("read or run the playbook, since playbooks live in an agent's workspace"),
    handle,
  );

export const playbookHandlers = {
  j5_playbook_save: runsPlaybook((input: PlaybookSaveRequest) =>
    Effect.gen(function* () {
      yield* ownerScope;
      const caller = yield* readCaller();
      const assignment = caller.caller?.agentPersonaAssignment;
      const authorityPolicy =
        assignment && isAgentPersonaAuthorityPolicy(assignment.authorityPolicy)
          ? mapAgentPersonaPolicy(assignment.authorityPolicy)
          : undefined;
      if (
        caller.limits.interactionMode === "plan" ||
        (assignment &&
          assignment.runtimeModeOverride !== "full-access" &&
          authorityPolicy !== "workspace-write" &&
          authorityPolicy !== "full-access")
      )
        return yield* playbookError(
          "capability_denied",
          "This agent's runtime policy cannot save playbook definitions. Use Save YAML in Settings or a writing agent.",
        );
      return yield* (yield* PlaybookStore).saveDefinitionFromTurn(yield* turnMessage, input);
    }),
  ),
  j5_playbook_list: readsPlaybooks(() =>
    Effect.gen(function* () {
      const { root } = yield* workspace;
      return yield* (yield* PlaybookStore).discover(root);
    }),
  ),
  j5_playbook_read: readsPlaybooks((input: typeof Read.Type) =>
    Effect.gen(function* () {
      const { root } = yield* workspace;
      return yield* (yield* PlaybookStore).read(root, input.name);
    }),
  ),
  j5_playbook_start: runsPlaybook((input: typeof Start.Type) =>
    Effect.gen(function* () {
      const { owner, root } = yield* workspace;
      const message = yield* turnMessage;
      if (message?.scheduledTaskId)
        yield* (yield* PlaybookStore).authorizeScheduledStart(message.scheduledTaskId, input.name);
      return yield* (yield* PlaybookCrewRelay).start({
        owner,
        root,
        name: input.name,
        key: input.client_request_id,
        ...(input.assignee === undefined ? {} : { assignee: input.assignee }),
      });
    }),
  ),
  j5_playbook_current: readsPlaybooks((input: typeof Current.Type) =>
    Effect.gen(function* () {
      return yield* (yield* PlaybookCrewRelay).current(yield* ownerScope, input.runId);
    }),
  ),
  j5_playbook_next: runsPlaybook((input: typeof Next.Type) =>
    mutate({ ...input, operation: "next" }),
  ),
  j5_playbook_back: runsPlaybook((input: typeof Movement.Type) =>
    mutate({ ...input, operation: "back" }),
  ),
  j5_playbook_revise: runsPlaybook((input: PlaybookReviseRequest) =>
    mutate({ ...input, operation: "revise" }),
  ),
  j5_playbook_assign: runsPlaybook((input: typeof Movement.Type) =>
    mutate({ ...input, operation: "assign" }),
  ),
  j5_playbook_complete: runsPlaybook((input: typeof Finish.Type) =>
    mutate({ ...input, operation: "complete" }),
  ),
  j5_playbook_cancel: runsPlaybook((input: typeof Mutation.Type) =>
    mutate({ ...input, operation: "cancel" }),
  ),
};
