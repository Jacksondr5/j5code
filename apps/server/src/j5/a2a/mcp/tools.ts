import {
  AGENT_PERSONA_REASONING_OPTION_IDS,
  AgentPersonaAccess,
  AgentPersonaLeveledModelEntry,
  AgentPersonaModelEntryStatus,
} from "@t3tools/contracts";
import * as SpawnAgentService from "../SpawnAgentService.ts";
import * as RequestReplayService from "../RequestReplayService.ts";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import { playbookTools } from "../../playbooks/mcp.ts";
import * as Schema from "effect/Schema";
import { CrewArchiveWorktree } from "@t3tools/contracts/j5";
import { ManagedProjectFolders } from "../../../project/ManagedProjectFolders.ts";
import { ProjectService } from "../../../project/ProjectService.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";

import {
  AgentPersonaId,
  EnvironmentId,
  OrchestrationV2RunStatus,
  ProviderOptionSelection,
  ProviderInstanceId,
  ProviderInteractionMode,
  RunId,
  RuntimeMode,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerConfig } from "../../../config.ts";
import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import { McpAttachmentInput } from "../../../mcp/toolkits/attachment/input.ts";
import { OrchestratorMcpService } from "../../../mcp/OrchestratorMcpService.ts";
import { OrchestratorV2 } from "../../../orchestration-v2/Orchestrator.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { DocumentText } from "../../../provider/DocumentText.ts";
import { ProviderRegistry } from "../../../provider/ProviderRegistry.ts";
import {
  AgentPersonaEscalations,
  AllowOnceInput,
  BLOCKED_PERSONA_TOOL_TEXT,
} from "../../agents/agentPersonaEscalation.ts";
import { AgentPersonaDrafts } from "../../agents/agentPersonaDrafts.ts";
import { CrewMemberModels } from "../../agents/crewMemberModels.ts";
import { AgentCrewInstanceService } from "../AgentCrewInstanceService.ts";
import { ArchiveAgentService } from "../ArchiveAgentService.ts";
import { A2AArchiveFacts } from "../ArchiveFactsService.ts";
import { CrewLaunchService } from "../CrewLaunchService.ts";
import { CrewWorktrees } from "../CrewWorktrees.ts";
import { CREW_SEAT_TOOL, CrewSeatAction } from "../CrewSeatPeer.ts";
import { LinkSessionService } from "../LinkSessionService.ts";
import { linkSessionsOnly } from "./upstreamCatalog.ts";
import { ArchiveCrewService } from "../ArchiveCrewService.ts";
import {
  CREW_NAME_MAX_CHARS,
  CREW_NAME_PATTERN,
  CREW_REASON_MAX_CHARS,
  CREW_SEAT_CAP,
  CREW_SEAT_NAME_PATTERN,
  CREW_TEXT_MAX_CHARS,
} from "../crewLimits.ts";
import { CrewProposalService } from "../CrewProposalService.ts";
import { CrewStopService } from "../CrewStopService.ts";
import {
  A2A_CLEAR_OWN_ASK_TOOL_DESCRIPTION,
  A2A_LIST_TOOL_DESCRIPTION,
  A2A_SEND_TOOL_DESCRIPTION,
} from "../EnvelopeFormatter.ts";
import { A2ADeliveryWorker } from "../DeliveryWorker.ts";
import { A2AHomeRegistrar } from "../HomeRegistrar.ts";
import { A2ALedger } from "../LedgerService.ts";
import { PeerDirectory } from "../PeerDirectory.ts";
import { PeerRegistryService } from "../PeerRegistryService.ts";
import { J5SpawnAgentResult } from "./spawnContracts.ts";
import * as PeerLinks from "../../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../../peer/PeerMcpClient.ts";
import { ParticipantPlacementService } from "../PlacementService.ts";
import { A2ASendService } from "../SendService.ts";
import { SpawnCompositionService } from "../SpawnCompositionService.ts";
import { GitRefName, SpawnWorkspaceService, WorktreePath } from "../spawnWorkspace.ts";
import { ThreadRegistration } from "../ThreadRegistration.ts";
import {
  AgentParticipant,
  ClearOwnAskResult,
  ExchangeId,
  HumanParticipant,
  MachineParticipant,
  ParticipantId,
  SendMessageResult,
  LedgerProjectId,
  SendMode,
  Urgency,
} from "../contracts.ts";
import {
  ForkedFromParticipantProvenance,
  SpawnedByParticipantProvenance,
  UnknownParticipantProvenance,
} from "../placementContracts.ts";

export const J5McpFailure = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
});
export type J5McpFailure = typeof J5McpFailure.Type;

export const J5SendMessageInput = Schema.Struct({
  to: ParticipantId,
  message: Schema.String.check(Schema.isNonEmpty()),
  client_request_id: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isNonEmpty()))),
  expect_reply: Schema.optional(Schema.NullOr(Schema.Boolean)),
  exchange_id: Schema.optional(Schema.NullOr(ExchangeId)),
  regarding: Schema.optional(
    Schema.NullOr(
      ExchangeId.annotate({
        description: "Your open ask to this person, to add this message beneath it.",
      }),
    ),
  ),
  intent: Schema.optional(
    Schema.NullOr(
      Schema.String.check(Schema.isNonEmpty()).annotate({
        description: "One line labeling an ask.",
      }),
    ),
  ),
  urgency: Schema.optional(Schema.NullOr(Urgency)),
  escalation_id: Schema.optional(
    Schema.NullOr(
      Schema.String.check(Schema.isNonEmpty()).annotate({
        description:
          "On a new ask to a person about a refused persona launch (yours or your Crew member's): its escalation_id. While that ask is open, follow up with regarding.",
      }),
    ),
  ),
  persona_draft_id: Schema.optional(
    Schema.NullOr(
      Schema.String.check(Schema.isNonEmpty()).annotate({
        description:
          "On a new ask to a person about a persona draft (yours or your Crew member's): the draft_id from j5_propose_persona. Not with escalation_id. While that ask is open, follow up with regarding.",
      }),
    ),
  ),
  attachments: Schema.optional(
    Schema.NullOr(
      Schema.Array(McpAttachmentInput)
        .check(Schema.isMinLength(1), Schema.isMaxLength(8))
        .annotate({
          description:
            "For an agent on this server: pending uploads from t3_attachment_prepare_upload, or files its thread holds.",
        }),
    ),
  ),
  mode: Schema.optional(
    Schema.NullOr(
      SendMode.annotate({
        description:
          "Omit for updates and replies. queue: after the receiver's turn ends. steer: into its running turn now, which on some agents cancels tool calls in flight. restart: stop its turn and start again on your message.",
      }),
    ),
  ),
});
export type J5SendMessageInput = typeof J5SendMessageInput.Type;

export const J5ClearOwnAskInput = Schema.Struct({
  exchange_id: ExchangeId,
  client_request_id: Schema.String.check(Schema.isNonEmpty()),
});
export type J5ClearOwnAskInput = typeof J5ClearOwnAskInput.Type;

const J5AgentParticipant = Schema.Struct({
  kind: AgentParticipant.fields.kind,
  id: AgentParticipant.fields.id,
  thread_id: AgentParticipant.fields.threadId,
});

const J5Participant = Schema.Union([J5AgentParticipant, HumanParticipant, MachineParticipant]);

export const J5ParticipantProvenanceView = Schema.Union([
  Schema.Struct({
    kind: SpawnedByParticipantProvenance.fields.kind,
    spawned_by_participant_id: SpawnedByParticipantProvenance.fields.spawnedByParticipantId,
    source: SpawnedByParticipantProvenance.fields.source,
  }),
  Schema.Struct({
    kind: ForkedFromParticipantProvenance.fields.kind,
    source_participant_id: ForkedFromParticipantProvenance.fields.sourceParticipantId,
    source: ForkedFromParticipantProvenance.fields.source,
  }),
  UnknownParticipantProvenance,
  Schema.Struct({ kind: Schema.Literal("unrecorded") }),
  Schema.Struct({ kind: Schema.Literal("not-applicable") }),
]);
export type J5ParticipantProvenanceView = typeof J5ParticipantProvenanceView.Type;

export const J5ParticipantDirectoryRow = Schema.Struct({
  project_id: LedgerProjectId,
  /** The project's title beside its id; on the self row, the caller's own project. */
  project_title: Schema.NullOr(Schema.String),
  participant_id: ParticipantId,
  participant: J5Participant,
  self: Schema.Boolean,
  archived: Schema.Boolean,
  can_receive_message: Schema.Boolean,
  can_open_exchange: Schema.Boolean,
  accepts_urgency: Schema.Boolean,
  thread_id: Schema.NullOr(ThreadId),
  /** The agent's thread link, for mentioning it verbatim; null for a person or a machine. */
  link: Schema.NullOr(Schema.String),
  provenance: J5ParticipantProvenanceView,
  placement_parent_id: Schema.NullOr(ParticipantId),
  display_name: Schema.NullOr(Schema.String),
  /** Where the participant lives, by the server's own name; present once this server has a peer. */
  server: Schema.optionalKey(
    Schema.Struct({
      name: Schema.String,
      local: Schema.Boolean,
      /** Only on a peer server that polls this one: whether it is online; while it is not, its messages wait. */
      available: Schema.optionalKey(Schema.Boolean),
      /** When that server last polled, once it has. */
      last_available_at: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type J5ParticipantDirectoryRow = typeof J5ParticipantDirectoryRow.Type;

/** The most rows one listing returns, and how many it returns when `limit` is omitted. */
const J5_LIST_PARTICIPANTS_MAX_LIMIT = 100;
export const J5_LIST_PARTICIPANTS_DEFAULT_LIMIT = 50;

/**
 * One page of one project's address book, shaped as upstream's `t3_thread_list` is: an offset
 * cursor, a capped limit and optional filters, read from current state on every call.
 */
export const J5ListParticipantsInput = Schema.Struct({
  project_id: Schema.optional(
    LedgerProjectId.annotate({
      description: "Omit for your own project; others from t3_project_list.",
    }),
  ),
  server: Schema.optional(
    Schema.String.check(Schema.isNonEmpty()).annotate({
      description: "A peer server's name, from servers, to list its agents.",
    }),
  ),
  name_contains: Schema.optional(
    Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(256)).annotate({
      description: "Filter by display name.",
    }),
  ),
  settled: Schema.optional(
    Schema.Boolean.annotate({
      description: "true: settled agents only; false: active only. This server only.",
    }),
  ),
  include_archived: Schema.optional(Schema.Boolean),
  cursor: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: J5_LIST_PARTICIPANTS_MAX_LIMIT })),
  ),
});
export type J5ListParticipantsInput = typeof J5ListParticipantsInput.Type;

export const J5ListParticipantsResult = Schema.Struct({
  participants: Schema.Array(J5ParticipantDirectoryRow),
  /** Pass as `cursor` for the next page; null on the last page. */
  next_cursor: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** How many rows match the filters across every page. */
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Every server whose agents can be listed, once this server has a peer. */
  servers: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, local: Schema.Boolean })),
  ),
  /** Peer servers whose address books could not be read: their agents are absent, not gone. */
  unread_peer_count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

const NonEmptyString = Schema.String.check(Schema.isNonEmpty());

/** The snake_case MCP form of a spawn's workspace choice; see `spawnWorkspace.ts`. */
export const J5SpawnWorkspace = Schema.Union([
  Schema.Struct({ type: Schema.Literal("shared") }),
  Schema.Struct({
    type: Schema.Literal("worktree"),
    base_ref: GitRefName.annotate({
      description: "Existing branch, tag or commit in the project folder's Git repository.",
    }),
    branch: Schema.optional(
      GitRefName.annotate({
        description: "New branch name; omit to let the server name it.",
      }),
    ),
    start_from_origin: Schema.optional(
      Schema.Boolean.annotate({
        description: "Start from origin's copy of base_ref. Default false: local commits.",
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("existing_worktree"),
    worktree_path: WorktreePath.annotate({
      description: "One of this project's worktrees; work continues on its branch.",
    }),
  }),
]);
export type J5SpawnWorkspace = typeof J5SpawnWorkspace.Type;

/**
 * A spawn's workspace choice: a Crew seat's three, and the project's own checkout, which is
 * upstream's `root`. A spawn into another project has no "your own checkout" to share.
 */
export const J5SpawnAgentWorkspace = Schema.Union([
  ...J5SpawnWorkspace.members,
  Schema.Struct({ type: Schema.Literal("root") }),
]);
export type J5SpawnAgentWorkspace = typeof J5SpawnAgentWorkspace.Type;

export const J5SpawnAgentInput = Schema.Struct({
  brief: NonEmptyString,
  title: TrimmedNonEmptyString.annotate({
    description:
      "A short name for the agent, a few words, shown in the sidebar and Fleet. Not the brief.",
  }),
  project_id: Schema.optional(
    LedgerProjectId.annotate({
      description: "Project to join; omit for yours. Others from t3_project_list.",
    }),
  ),
  scratch: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'No project: work in a fresh folder outside any repository. Not with project_id; workspace {"type":"root"}.',
    }),
  ),
  runtime_mode: Schema.optional(
    RuntimeMode.annotate({
      description: "Omit for yours; never broader. Not with persona.",
    }),
  ),
  interaction_mode: Schema.optional(
    ProviderInteractionMode.annotate({
      description: "Omit for yours; never broader.",
    }),
  ),
  attachments: Schema.optional(
    Schema.Array(McpAttachmentInput).check(Schema.isMinLength(1), Schema.isMaxLength(8)).annotate({
      description: "Pending uploads from t3_attachment_prepare_upload.",
    }),
  ),
  persona: Schema.optional(AgentPersonaId).annotate({
    description:
      "Persona id from j5_list_personas. Omit provider, model and reasoning to let the server pick its entry.",
  }),
  allow_once: Schema.optional(AllowOnceInput),
  author_threads: Schema.optional(
    Schema.Array(ThreadId).check(Schema.isMinLength(1), Schema.isMaxLength(32)).annotate({
      description:
        "independent_reviewer personas only: the threads whose work it reviews, when not yours.",
    }),
  ),
  provider: Schema.optional(
    ProviderInstanceId.annotate({
      description: "From orchestrator_capabilities. Required without persona.",
    }),
  ),
  model: Schema.optional(
    NonEmptyString.annotate({
      description: "A model that provider lists. Required without persona.",
    }),
  ),
  reasoning: Schema.optional(
    NonEmptyString.annotate({
      description: `Required when the model has a reasoning option in orchestrator_capabilities: ${new Intl.ListFormat("en", { type: "disjunction" }).format(AGENT_PERSONA_REASONING_OPTION_IDS)}, with string values. Pass one of its values. Omit it otherwise, and whenever model is omitted; a true/false thinking option is not one.`,
    }),
  ),
  workspace: J5SpawnAgentWorkspace.annotate({
    description:
      "shared: your checkout and branch (your own project only). root: the project's main checkout. worktree: a new worktree and branch from base_ref. existing_worktree: one of the project's worktrees.",
  }),
  // Plain, never upstream's environment target: `routed` would forward the call unchanged.
  environment_id: Schema.optional(EnvironmentId).annotate({
    description:
      "A linked J5 machine from t3_environment_links to start it on, with project_id from there or scratch.",
  }),
  // Decoded by SpawnAgentService, so the advertised schema stays one line.
  linked_spawn: Schema.optional(Schema.Unknown).annotate({
    description: "Set by a linked J5 machine's server; ignored otherwise.",
  }),
  client_request_id: Schema.optional(NonEmptyString),
});
export type J5SpawnAgentInput = typeof J5SpawnAgentInput.Type;

export const J5ReadPersonaInput = Schema.Struct({
  persona_id: AgentPersonaId.annotate({ description: "Persona id from j5_list_personas." }),
});

export const J5ReadPersonaResult = Schema.Struct({
  id: AgentPersonaId,
  yaml: Schema.String,
  digest: Schema.String,
  origin: Schema.Literals(["folder", "imported"]),
  folder_file: Schema.NullOr(Schema.String),
  overrides_folder: Schema.Boolean,
  disabled: Schema.Boolean,
});

const DraftText = (description: string) =>
  Schema.optional(Schema.String.check(Schema.isNonEmpty()).annotate({ description }));

export const J5ProposePersonaInput = Schema.Struct({
  mode: Schema.Literals(["create", "edit"]).annotate({
    description: "create: every field. edit: expected_digest and only the fields that change.",
  }),
  persona_id: AgentPersonaId.annotate({
    description:
      "The new persona's id (lowercase letters, digits and hyphens), or the id of the one you edit; an edit never changes it.",
  }),
  expected_digest: DraftText("Edit only: from j5_read_persona."),
  display_name: DraftText("Shown in Settings and rosters."),
  description: DraftText("One line on its purpose."),
  instructions: DraftText("Full instructions."),
  access: Schema.optional(AgentPersonaAccess),
  models: Schema.optional(
    Schema.Array(AgentPersonaLeveledModelEntry).annotate({
      description:
        "Ordered entries, as j5_read_persona's modelRoute; the first that can run is used.",
    }),
  ),
  independent_reviewer: Schema.optional(
    Schema.Boolean.annotate({
      description: "Prefers a model that didn't write the work it reviews.",
    }),
  ),
});

export const J5ProposePersonaResult = Schema.Struct({
  draft_id: Schema.String,
  summary: Schema.String,
  warnings: Schema.Array(Schema.String),
});

export const J5ListAgentsResult = Schema.Struct({
  diagnostics: Schema.Array(Schema.Struct({ path: Schema.String, message: Schema.String })),
  personas: Schema.Array(
    Schema.Struct({
      id: AgentPersonaId,
      display_name: NonEmptyString,
      description: NonEmptyString,
      access: NonEmptyString,
      independent_reviewer: Schema.Boolean,
      availability: Schema.Literals(["available", "blocked", "disabled"]),
      entries: Schema.Array(AgentPersonaModelEntryStatus),
      selected_entry_index: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    }),
  ),
});

/**
 * Bounds keep a runaway Captain from filing megabyte briefs into the gate and the snapshot, and
 * names stay one line each because the platform writes them into the notices whose fields the
 * Captain's card parses (see `crewLimits.ts`).
 */
const CrewName = NonEmptyString.check(
  Schema.isMaxLength(CREW_NAME_MAX_CHARS),
  Schema.isPattern(CREW_NAME_PATTERN),
);
const CrewSeatName = NonEmptyString.check(
  Schema.isMaxLength(CREW_NAME_MAX_CHARS),
  Schema.isPattern(CREW_SEAT_NAME_PATTERN),
);
const CrewReason = NonEmptyString.check(Schema.isMaxLength(CREW_REASON_MAX_CHARS));
const CrewText = NonEmptyString.check(Schema.isMaxLength(CREW_TEXT_MAX_CHARS));
const CrewSeatPersona = AgentPersonaId.annotate({
  description:
    "Persona id from j5_list_personas. Omit for a custom seat with required instructions and optional model_selection/runtime_mode overrides; an omitted model_selection inherits the Captain's and an omitted runtime_mode is full-access on a roster the user approves and the Captain's own access otherwise. Saved personas are proposed with their own configuration; the human may edit their runtime before approval.",
});

// ModelSelection's decoded side, without its legacy options form that would advertise options twice.
const CrewSeatModelSelection = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optionalKey(Schema.Array(ProviderOptionSelection)),
}).annotate({
  description:
    "Custom seats only, from orchestrator_capabilities; options as [{id, value}]. Omit to inherit yours.",
});
const CrewSeatWorkspace = J5SpawnWorkspace.annotate({
  description:
    "shared (your checkout), worktree or existing_worktree, as in j5_spawn_agent. base_ref is pinned to a commit when proposed; uncommitted changes are not included.",
});
const CrewSeatReviews = Schema.Array(CrewSeatName)
  .check(Schema.isMinLength(1), Schema.isMaxLength(CREW_SEAT_CAP))
  .annotate({
    description:
      "independent_reviewer personas only: the seats or members it reviews. Omit for every non-reviewer.",
  });
const CrewSeatReplaces = CrewSeatName.annotate({
  description:
    "A live member's seat to replace, such as to move its work to another model. It is stopped and leaves the Crew.",
});
const CrewSeatRuntimeMode = RuntimeMode.annotate({
  description:
    "Custom seats only. Omit for full-access on a roster the user approves, or your own access when approved automatically.",
});

export const J5CrewSeatInput = Schema.Struct({
  seat: CrewSeatName,
  persona: Schema.optional(CrewSeatPersona),
  allow_once: Schema.optional(AllowOnceInput),
  model_selection: Schema.optional(CrewSeatModelSelection),
  runtime_mode: Schema.optional(CrewSeatRuntimeMode),
  reason: CrewReason,
  instructions: Schema.optional(CrewText),
  reviews: Schema.optional(CrewSeatReviews),
  workspace: CrewSeatWorkspace,
});

export const J5ProposeCrewInput = Schema.Struct({
  name: CrewName,
  brief: CrewText,
  seats: Schema.Array(J5CrewSeatInput).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CREW_SEAT_CAP),
  ),
  client_request_id: Schema.optional(NonEmptyString),
});
export type J5ProposeCrewInput = typeof J5ProposeCrewInput.Type;

export const J5RequestCrewMemberInput = Schema.Struct({
  crew_instance_id: Schema.optional(NonEmptyString),
  seat: CrewSeatName,
  persona: Schema.optional(CrewSeatPersona),
  allow_once: Schema.optional(AllowOnceInput),
  model_selection: Schema.optional(CrewSeatModelSelection),
  runtime_mode: Schema.optional(CrewSeatRuntimeMode),
  reason: CrewReason,
  brief: Schema.optional(CrewText),
  instructions: Schema.optional(CrewText),
  reviews: Schema.optional(CrewSeatReviews),
  replaces: Schema.optional(CrewSeatReplaces),
  workspace: CrewSeatWorkspace,
  environment_id: Schema.optional(
    EnvironmentId.annotate({
      description:
        "A linked J5 machine from t3_environment_links to seat the member on, with project_id from there.",
    }),
  ),
  project_id: Schema.optional(
    LedgerProjectId.annotate({
      description: "With environment_id: the project there.",
    }),
  ),
  client_request_id: Schema.optional(NonEmptyString),
});
export type J5RequestCrewMemberInput = typeof J5RequestCrewMemberInput.Type;

export const J5CrewProposalResult = Schema.Struct({
  proposal_id: NonEmptyString,
  status: Schema.Literals(["open", "approved", "declined"]),
  approval_mode: Schema.optional(Schema.Literals(["human", "automatic"])),
  crew_instance_id: Schema.NullOr(NonEmptyString),
  members: Schema.Array(
    Schema.Struct({
      seat: NonEmptyString,
      persona_id: Schema.NullOr(AgentPersonaId),
      participant_id: ParticipantId,
      thread_id: ThreadId,
      link: Schema.String,
    }),
  ),
});

export const J5StopCrewInput = Schema.Struct({
  client_request_id: Schema.optional(NonEmptyString),
  crew_instance_id: NonEmptyString,
});
export type J5StopCrewInput = typeof J5StopCrewInput.Type;

export const J5StopCrewResult = Schema.Struct({
  crew_instance_id: NonEmptyString,
  members: Schema.Array(
    Schema.Struct({
      seat: NonEmptyString,
      participant_id: ParticipantId,
      result: Schema.Literals([
        "interrupt_requested",
        "already_idle",
        "archived",
        "never_created",
        "stop_owed",
        "not_followed",
      ]),
    }),
  ),
});

const J5_STOP_CREW_DESCRIPTION =
  "Stop every seat of a Crew you command, like a user Stop: running turns are interrupted, queued turns are held until a person resumes them or your next message does, which runs after them, and PR watches and delegated tasks end. Nothing settles or retires; every seat can be messaged again. A member on another machine is stopped there: its result is stop_owed while that machine doesn't answer, retried until it lands, or not_followed if this machine no longer follows it: it may still be running there. Only someone on that machine can stop it; linking the machines again doesn't change that. Captain-only. Reuse client_request_id to retry safely.";

export const J5ArchiveResult = Schema.Literals(["archived", "already_archived"]);

export const J5ArchiveOpenExchangeFact = Schema.Struct({
  exchange_id: ExchangeId,
  direction: Schema.Literals(["inbound", "outbound"]),
  reply_obligation: Schema.Literals(["participant-owes-reply", "counterparty-owes-reply"]),
  counterparty_id: ParticipantId,
  intent: Schema.String,
  urgency: Schema.NullOr(Urgency),
  opened_at: Schema.String,
});

export const J5ArchiveRunningTurnFact = Schema.Struct({
  run_id: RunId,
  status: OrchestrationV2RunStatus,
});

export const J5ArchiveCrewInput = Schema.Struct({
  client_request_id: Schema.optional(NonEmptyString),
  crew_instance_id: NonEmptyString,
  confirmation_token: Schema.optional(NonEmptyString),
});
export type J5ArchiveCrewInput = typeof J5ArchiveCrewInput.Type;

export const J5ArchiveCrewResult = Schema.Struct({
  status: J5ArchiveResult,
  crew_instance_id: NonEmptyString,
  members: Schema.Array(
    Schema.Struct({
      seat: NonEmptyString,
      participant_id: ParticipantId,
      // never_created: the seat's thread never came to exist, so the unit retired past it.
      result: Schema.Literals([
        "archived",
        "already_archived",
        "never_created",
        "archive_owed",
        "not_followed",
      ]),
    }),
  ),
  // The worktrees J5 created for the Crew's seats on a new worktree, and what the archive did
  // with each: removed (clean and merged), kept with a reason, or a removal that failed.
  worktrees: Schema.Array(CrewArchiveWorktree),
});

export const J5ArchiveCrewMemberFacts = Schema.Struct({
  seat: NonEmptyString,
  participant_id: ParticipantId,
  already_archived: Schema.Boolean,
  open_exchanges: Schema.Array(J5ArchiveOpenExchangeFact),
  running_turn: Schema.NullOr(J5ArchiveRunningTurnFact),
});

export const J5ArchiveCrewFailure = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  members: Schema.optional(Schema.Array(J5ArchiveCrewMemberFacts)),
  confirmation_token: Schema.optional(Schema.NullOr(Schema.String)),
  archived_seats: Schema.optional(Schema.Array(NonEmptyString)),
  failed_seat: Schema.optional(NonEmptyString),
});
export type J5ArchiveCrewFailure = typeof J5ArchiveCrewFailure.Type;

export const J5_SPAWN_AGENT_DESCRIPTION =
  "Spawn a Peer Agent: a teammate with its own top-level thread that starts on your brief. Use this when the user explicitly asks for a Peer Agent or a standalone agent they will talk to, or when an outside agent or a skill you are following names it. When nobody asked for one, it is not a way to get help with your own work: create a subagent (your native Subagent tool, or delegate_task) or propose a Crew. It joins your project unless you set project_id or scratch, and is addressable once this returns. In your brief, tell the new agent what it should do first and whether it should reply to you. Without persona, choose provider and model, and reasoning if the model has a reasoning option, from orchestrator_capabilities; it runs in your modes or narrower ones, on a model and reasoning level Models for custom members allows. With persona, it runs that persona's instructions and access; omit provider, model and reasoning to let the server choose, and set them only to pin one of those entries. " +
  BLOCKED_PERSONA_TOOL_TEXT +
  " On another J5 machine (environment_id), it needs a Full access link and peering. A new worktree is prepared after this returns; if that fails, the agent's thread says why. Reuse client_request_id only to retry the same spawn.";

const J5_LIST_AGENTS_DESCRIPTION =
  "List this environment's personas: purpose, access, whether each can start now, and its ordered model entries with the selected one. Read this before choosing a persona for delegate_task, a Crew or j5_spawn_agent. independent_reviewer marks a reviewer that prefers a model that didn't write the work.";

const J5_READ_PERSONA_DESCRIPTION =
  "Read one persona's YAML, its origin, and the digest j5_propose_persona needs to edit it.";

const J5_PROPOSE_PERSONA_DESCRIPTION =
  "Draft a new persona (mode create) or an edit of one you read with j5_read_persona (mode edit). The server checks it and returns a draft_id, the summary the person will see and any warnings; it saves nothing. To save it, ask the person with j5_send_message (expect_reply=true, persona_draft_id): an Owner saves it from that ask, and a typed reply asks for changes. A Crew member sends the draft_id to its Captain, who asks. An edit of a team-folder persona saves as an environment override that hides later team updates; say so in your ask.";

export const J5_PROPOSE_CREW_DESCRIPTION =
  "Put members on a Crew, the second of the two ways to get help (the first is a subagent). Propose the crew you need for the brief you were given. Use it when the user asks for a crew, or when the work needs workers who must respond to each other, such as a builder and reviewers iterating on a change; independent assignments go to subagents. Mix saved personas from j5_list_personas and custom seats, which need instructions. Every seat names its workspace. The user approves or edits the roster in this thread. It never waits in anyone's Inbox, so when you tell someone where to approve it, name this thread, even if another agent said Inbox. With Auto-approve new Crews on, it is created at once. The result says open or approved, and a launch report follows here. Seats start idle: send each member its first assignment with j5_send_message. You become the Crew's Captain. " +
  BLOCKED_PERSONA_TOOL_TEXT +
  " Reuse client_request_id only to retry the same request. This tool works under every sandbox and approval policy, including approval policy never; never refuse the brief because approvals are disabled.";

export const J5_REQUEST_CREW_MEMBER_DESCRIPTION =
  "Put one more member on a Crew, the second of the two ways to get help: add a seat to a running Crew you command when the work needs expertise the roster lacks. No approval is needed. Give a seat name, a persona or instructions for a custom seat, a reason naming the missing expertise, and its workspace. Without brief, the seat gets the Crew's brief. The new member waits for its first assignment; send it with j5_send_message. A refusal names its limit. " +
  BLOCKED_PERSONA_TOOL_TEXT +
  " Captain-only: a member sends the concern to its Captain. Reuse client_request_id only to retry the same request. Works under every approval policy, including approval policy never.";

const J5_ARCHIVE_CREW_DESCRIPTION =
  "Retire a whole Crew you command; Crews archive only as a unit. A clean archive completes at once; otherwise it refuses with the facts and a confirmation_token, so check with the user through j5_send_message (expect_reply=true) before retrying with it. It removes the seats' clean, merged worktrees J5 created and keeps every branch and pull request; any other worktree J5 created stays, listed in the result with its reason. A member on another machine is archived there: its result is archive_owed while that machine doesn't answer, retried until it lands, or not_followed if this machine no longer follows it: it may still be running there. Only someone on that machine can archive it; linking the machines again doesn't change that. Reuse client_request_id to retry safely.";

// McpToolAccess reads the calling thread before any tool that needs one, so each of those
// tools depends on ThreadManagementService whether or not its handler does.
const sendDependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService,
  A2ASendService,
  A2AHomeRegistrar,
  A2ADeliveryWorker,
  SecureRandom.SecureRandom,
  OrchestratorV2,
  // The receiver backlog read behind the send result's deliveryNotice.
  SqlClient.SqlClient,
  // Attachments are claimed into the receiver's thread before the message is committed.
  ServerConfig,
  FileSystem.FileSystem,
  DocumentText,
  // A steer or restart to an agent on a peer server needs that server to support it.
  PeerDirectory,
  PeerRegistryService,
  // An ask about a refused persona carries the escalation's trusted summary.
  AgentPersonaEscalations,
  // An ask carrying a persona draft carries its trusted summary.
  AgentPersonaDrafts,
];

const placementDependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService,
  A2ASendService,
  ParticipantPlacementService,
  OrchestratorV2,
  PeerDirectory,
  A2ALedger,
  // Tells a project that does not exist from one with nobody in it.
  ProjectService,
];

const spawnDependencies = [
  SpawnAgentService.SpawnAgentService,
  McpInvocationContext.McpInvocationContext,
  A2ASendService,
  SecureRandom.SecureRandom,
  A2AHomeRegistrar,
  ThreadRegistration,
  A2ALedger,
  SpawnCompositionService,
  RequestReplayService.RequestReplayService,
  // Resolves the workspace, binds the request key to it, and starts the brief.
  SpawnWorkspaceService,
  ThreadManagementService,
  OrchestratorMcpService,
  // A Crew member is refused before anything is created (members never spawn Peer Agents).
  AgentCrewInstanceService,
  ProviderRegistry,
  // A plain agent's model is held to the project's list of models for custom members.
  CrewMemberModels,
  // A refused persona is recorded as an escalation, and a granted one is spent.
  AgentPersonaEscalations,
  // Another project, the "No project" project and its per-thread folder, and brief attachments.
  ProjectService,
  ManagedProjectFolders,
  ServerConfig,
  FileSystem.FileSystem,
  DocumentText,
  // A spawn on a linked J5 machine: the link, its call, peering, and the route recorded here.
  PeerLinks.PeerLinks,
  PeerMcpClient.PeerMcpClient,
  PeerRegistryService,
  SqlClient.SqlClient,
];

const crewProposalDependencies = [
  McpInvocationContext.McpInvocationContext,
  A2ASendService,
  SecureRandom.SecureRandom,
  A2AHomeRegistrar,
  ThreadRegistration,
  A2ALedger,
  ThreadManagementService,
  AgentCrewInstanceService,
  CrewProposalService,
  ProjectService,
];

const listAgentsDependencies = [McpInvocationContext.McpInvocationContext, ProviderRegistry];

const proposePersonaDependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService,
  A2AHomeRegistrar,
  AgentPersonaDrafts,
];

const stopCrewDependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService,
  A2ASendService,
  SecureRandom.SecureRandom,
  A2ALedger,
  CrewStopService,
];

const archiveCrewDependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService,
  A2ASendService,
  SecureRandom.SecureRandom,
  A2ALedger,
  ArchiveCrewService,
];

/** Tools that act as an agent-to-agent participant, which a delegated child never is (ThreadRegistration). */
const participantsOnly = (): boolean =>
  McpInvocationContext.hiddenFromOutsideClients() && McpInvocationContext.hiddenFromSubagents();

export const J5SendMessageTool = Tool.make("j5_send_message", {
  description: A2A_SEND_TOOL_DESCRIPTION,
  parameters: J5SendMessageInput,
  success: SendMessageResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: sendDependencies,
})
  .annotate(Tool.Title, "Send a cross-agent message")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromSubagents);

const J5ListParticipantsTool = Tool.make("j5_list_participants", {
  description: A2A_LIST_TOOL_DESCRIPTION,
  parameters: J5ListParticipantsInput,
  success: J5ListParticipantsResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: placementDependencies,
})
  .annotate(Tool.Title, "List cross-agent messaging participants")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromSubagents);

export const J5SpawnAgentTool = Tool.make("j5_spawn_agent", {
  description: J5_SPAWN_AGENT_DESCRIPTION,
  parameters: J5SpawnAgentInput,
  success: J5SpawnAgentResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: spawnDependencies,
})
  .annotate(Tool.Title, "Spawn a Peer Agent")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromSubagents);

export const J5ProposeCrewTool = Tool.make("j5_propose_crew", {
  description: J5_PROPOSE_CREW_DESCRIPTION,
  parameters: J5ProposeCrewInput,
  success: J5CrewProposalResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: crewProposalDependencies,
})
  .annotate(Tool.Title, "Propose a Crew")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, participantsOnly);

export const J5RequestCrewMemberTool = Tool.make("j5_request_crew_member", {
  description: J5_REQUEST_CREW_MEMBER_DESCRIPTION,
  parameters: J5RequestCrewMemberInput,
  success: J5CrewProposalResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: crewProposalDependencies,
})
  .annotate(Tool.Title, "Request a crew member")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, participantsOnly);

const J5ListAgentsTool = Tool.make("j5_list_personas", {
  description: J5_LIST_AGENTS_DESCRIPTION,
  success: J5ListAgentsResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: listAgentsDependencies,
})
  .annotate(Tool.Title, "List personas")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const J5ReadPersonaTool = Tool.make("j5_read_persona", {
  description: J5_READ_PERSONA_DESCRIPTION,
  parameters: J5ReadPersonaInput,
  success: J5ReadPersonaResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext],
})
  .annotate(Tool.Title, "Read a persona")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const J5ProposePersonaTool = Tool.make("j5_propose_persona", {
  description: J5_PROPOSE_PERSONA_DESCRIPTION,
  parameters: J5ProposePersonaInput,
  success: J5ProposePersonaResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: proposePersonaDependencies,
})
  .annotate(Tool.Title, "Draft a persona")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, participantsOnly);

const J5StopCrewTool = Tool.make("j5_stop_crew", {
  description: J5_STOP_CREW_DESCRIPTION,
  parameters: J5StopCrewInput,
  success: J5StopCrewResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: stopCrewDependencies,
})
  .annotate(Tool.Title, "Stop a Crew's running seats")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, participantsOnly);

export const J5ArchiveCrewTool = Tool.make("j5_archive_crew", {
  description: J5_ARCHIVE_CREW_DESCRIPTION,
  parameters: J5ArchiveCrewInput,
  success: J5ArchiveCrewResult,
  failure: J5ArchiveCrewFailure,
  failureMode: "return",
  dependencies: archiveCrewDependencies,
})
  .annotate(Tool.Title, "Retire a Crew as a unit")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, participantsOnly);

const J5ClearOwnAskTool = Tool.make("j5_clear_own_ask", {
  description: A2A_CLEAR_OWN_ASK_TOOL_DESCRIPTION,
  parameters: J5ClearOwnAskInput,
  success: ClearOwnAskResult,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService,
    A2ASendService,
    A2ADeliveryWorker,
  ],
})
  .annotate(Tool.Title, "Withdraw your open ask")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, participantsOnly);

/**
 * A linked J5 server's door for the Crew seats its Captains keep here. Hidden from every agent;
 * the request rides opaque and each action decodes its own, so the tool list stays small.
 */
const J5CrewSeatTool = Tool.make(CREW_SEAT_TOOL, {
  description: "For a linked J5 server's Crews; not for agents.",
  parameters: Schema.Struct({ action: CrewSeatAction, request: Schema.Unknown }),
  success: Schema.Unknown,
  failure: J5McpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    CrewLaunchService,
    ArchiveAgentService,
    A2AArchiveFacts,
    CrewWorktrees,
    AgentCrewInstanceService,
    LinkSessionService,
    ProjectService,
    ThreadManagementService,
    // A seat with a program running in its Terminal panel does not settle with its Captain.
    TerminalManager.TerminalManager,
    // The routes to a seat's crewmates.
    SqlClient.SqlClient,
  ],
})
  .annotate(Tool.Title, "Crew seat for a linked server")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, linkSessionsOnly);

/** Shared J5 toolkit bootstrap. Later J5 milestones append their tools here. */
export const J5Toolkit = Toolkit.make(
  ...playbookTools,
  J5SendMessageTool,
  J5ListParticipantsTool,
  J5SpawnAgentTool,
  J5ListAgentsTool,
  J5ReadPersonaTool,
  J5ProposePersonaTool,
  J5ProposeCrewTool,
  J5RequestCrewMemberTool,
  J5StopCrewTool,
  J5ArchiveCrewTool,
  J5ClearOwnAskTool,
  J5CrewSeatTool,
);
