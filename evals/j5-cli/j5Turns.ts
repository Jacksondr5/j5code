/**
 * Turns J5's server builds, rendered from source so a case never copies their text. A case names
 * each one under `j5Turns` and places it with `{{j5:<name>}}` in its prompt or an earlier turn's
 * text; the case supplies only the facts (brief, roster, message bodies).
 */
import { formatPlaybookCatalog } from "../../apps/server/src/j5/playbooks/turnCatalog.ts";
import { withInlineContext } from "../../apps/server/src/orchestration-v2/ContextHandoffDelivery.ts";
import type { ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { AgentCrewInstance } from "../../apps/server/src/j5/a2a/AgentCrewInstanceService.ts";
import type { CrewProposal } from "../../apps/server/src/j5/a2a/AgentCrewProposalService.ts";
import type {
  ExchangeId,
  LedgerProjectId,
  ParticipantId,
} from "../../apps/server/src/j5/a2a/contracts.ts";
import { crewLaunchReportText } from "../../apps/server/src/j5/a2a/crewGateNotice.ts";
import { deliveryContext } from "../../apps/server/src/j5/a2a/CrewTurnContext.ts";
import {
  formatClosedHumanEnvelope,
  formatPeerEnvelope,
} from "../../apps/server/src/j5/a2a/EnvelopeFormatter.ts";
import { spawnFirstTurnText } from "../../apps/server/src/j5/a2a/spawnIds.ts";
import { declinedReply } from "../../apps/server/src/j5/agents/agentPersonaEscalation.ts";
import type { McpToolUseCase } from "../mcp-tool-use/run.ts";
import { PROJECT } from "./j5Results.ts";

const PeerMessage = Schema.Struct({
  from: Schema.String,
  message: Schema.String,
  exchangeId: Schema.optional(Schema.String),
});
const Member = Schema.Struct({
  seat: Schema.String,
  participantId: Schema.String,
  threadId: Schema.String,
  /** A saved persona id; a custom seat has none. */
  persona: Schema.optional(Schema.String),
  responsibility: Schema.String,
});
const Crew = Schema.Struct({
  name: Schema.String,
  instanceId: Schema.String,
  captainParticipantId: Schema.String,
  captainThreadId: Schema.String,
  brief: Schema.String,
  roster: Schema.Array(Member),
});

/** A seat's first turn: the Crew context CrewTurnContext puts ahead of the Captain's first message. */
const CrewFirstTurn = Schema.Struct({
  crewFirstTurn: Schema.Struct({ crew: Crew, seat: Schema.String, assignment: PeerMessage }),
});
/** A message from another agent, as the delivery worker wraps it. */
const PeerTurn = Schema.Struct({ peerMessage: PeerMessage });
/** The Captain's launch report for an approved roster whose seats wait for their first work. */
const LaunchReport = Schema.Struct({
  crewLaunchReport: Schema.Struct({ crew: Crew, proposalId: Schema.String }),
});

/** A person's "Don't allow" on the agent's ask about a refused persona, as the Inbox answers it. */
const PersonaDeclined = Schema.Struct({
  personaDeclined: Schema.Struct({
    from: Schema.String,
    name: Schema.optional(Schema.String),
    exchangeId: Schema.String,
    intent: Schema.String,
    personaId: Schema.String,
    escalationId: Schema.String,
  }),
});

export const J5Turns = Schema.Record(
  Schema.String,
  Schema.Union([CrewFirstTurn, PeerTurn, LaunchReport, PersonaDeclined]),
);
type J5Turn = (typeof J5Turns.Type)[string];

const envelope = (message: typeof PeerMessage.Type) =>
  formatPeerEnvelope({
    senderId: message.from as ParticipantId,
    originProjectId: PROJECT.project_id as LedgerProjectId,
    originProjectTitle: PROJECT.project_title,
    exchangeId: (message.exchangeId ?? null) as Parameters<
      typeof formatPeerEnvelope
    >[0]["exchangeId"],
    message: message.message,
  });

const render = (turn: J5Turn): string => {
  if ("peerMessage" in turn) return envelope(turn.peerMessage);
  if ("personaDeclined" in turn) {
    const declined = turn.personaDeclined;
    return formatClosedHumanEnvelope({
      senderId: declined.from as ParticipantId,
      senderLabel: declined.name,
      answeredAsk: { exchangeId: declined.exchangeId as ExchangeId, intent: declined.intent },
      message: declinedReply(declined),
    });
  }
  if ("crewFirstTurn" in turn) {
    const { crew, seat, assignment } = turn.crewFirstTurn;
    const self = crew.roster.find((member) => member.seat === seat);
    if (self === undefined) throw new Error(`Seat ${seat} is not on the roster.`);
    const first = spawnFirstTurnText({
      brief: crew.brief,
      participantId: self.participantId,
      projectId: PROJECT.project_id,
      projectTitle: PROJECT.project_title,
      spawnedByParticipantId: crew.captainParticipantId,
      spawnerThreadId: crew.captainThreadId,
      crew: {
        displayName: crew.name,
        instanceId: crew.instanceId,
        seatName: seat,
        captainParticipantId: crew.captainParticipantId,
        roster: crew.roster.map((member) => ({
          seat: member.seat,
          participantId: member.participantId,
          agentDisplayName: member.persona ?? "custom",
          reason: member.responsibility,
        })),
      },
    });
    return `${deliveryContext(first)}${envelope(assignment)}`;
  }
  const { crew, proposalId } = turn.crewLaunchReport;
  const seats = crew.roster.map((member) => ({
    seat: member.seat,
    agentId: member.persona ?? null,
    reason: member.responsibility,
  }));
  const proposal = {
    id: proposalId,
    kind: "roster",
    approvalMode: "human",
    displayName: crew.name,
    requestedSeats: seats,
    approvedSeats: seats,
  } as unknown as CrewProposal;
  const instance = {
    id: crew.instanceId,
    version: 1,
    members: crew.roster.map((member) => ({
      seatName: member.seat,
      agentId: member.persona ?? null,
      participantId: member.participantId as ParticipantId,
      threadId: member.threadId as ThreadId,
      addedVersion: 1,
      reason: member.responsibility,
      notStarted: true,
    })),
  } as unknown as AgentCrewInstance;
  return crewLaunchReportText({
    proposal,
    instance,
    verdicts: new Map(crew.roster.map((member) => [member.seat, { kind: "waiting" } as const])),
    windowMs: 0,
  });
};

const decodeCatalog = Schema.decodeUnknownSync(
  Schema.Struct({
    playbooks: Schema.Array(Schema.Struct({ name: Schema.String, description: Schema.String })),
  }),
);
const decodeTurns = Schema.decodeUnknownSync(J5Turns);

const resolved = (testCase: McpToolUseCase) => {
  if (JSON.stringify(testCase).includes("{{j5:"))
    throw new Error(`${testCase.id}: a {{j5:...}} placeholder is left unfilled.`);
  return testCase;
};

/** The case with each `{{j5:<name>}}` in its prompt and earlier turns replaced by that turn. */
export const withJ5Turns = (testCase: McpToolUseCase, raw: unknown): McpToolUseCase => {
  if ((raw as { readonly includeSavedPlaybooks?: boolean }).includeSavedPlaybooks) {
    const { playbooks } = decodeCatalog(testCase.setup.mocks?.j5_playbook_list);
    return resolved({
      ...testCase,
      prompt: withInlineContext(formatPlaybookCatalog(playbooks), testCase.prompt),
    });
  }
  const spec = (raw as { readonly j5Turns?: unknown }).j5Turns;
  if (spec === undefined) return resolved(testCase);
  const turns = decodeTurns(spec);
  const fill = (text: string) =>
    text.replace(/\{\{j5:([\w-]+)\}\}/g, (_, name: string) => {
      const turn = turns[name];
      if (turn === undefined) throw new Error(`${testCase.id}: no j5Turns entry named ${name}.`);
      return render(turn);
    });
  return resolved({
    ...testCase,
    prompt: fill(testCase.prompt),
    setup: {
      ...testCase.setup,
      ...(testCase.setup.priorTurns === undefined
        ? {}
        : {
            priorTurns: testCase.setup.priorTurns.map((turn) =>
              turn.text === undefined ? turn : { ...turn, text: fill(turn.text) },
            ),
          }),
    },
  });
};
