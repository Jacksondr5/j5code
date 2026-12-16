import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

import { clearDraftAgent, readDraftAgentPersonaId } from "../j5/agents/agentDraftState";
import { appAtomRegistry } from "./atom-registry";
import { restoredNewTaskDraftKey } from "./new-task-draft-key";
import { recoverFailedThreadDraft } from "./recover-failed-thread-draft";
import { threadOutboxManager } from "./thread-outbox";
import {
  decodeQueuedThreadMessage,
  encodeQueuedThreadMessage,
  type QueuedThreadMessage,
} from "./thread-outbox-model";
import { createThreadOutboxDelivery, restoreRejectedQueuedMessage } from "./threadOutboxDelivery";
import { getComposerDraftSnapshot } from "./use-composer-drafts";
import { dispatchingQueuedMessageIdsAtom } from "./use-thread-outbox";

const startTurn = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("expo-file-system", () => ({
  Directory: class {
    create() {}
  },
  File: class {
    exists = false;
  },
  Paths: { document: "/documents" },
}));
vi.mock("../lib/atomic-file", () => ({ writeFileAtomically: async () => {} }));
vi.mock("./thread-outbox-storage", () => ({
  expoThreadOutboxStorage: {
    load: async () => ({ messages: [], errors: [] }),
    write: async () => {},
    remove: async () => {},
  },
  flushThreadOutboxWrites: async () => {},
}));
vi.mock("../lib/uuid", () => ({ randomHex: () => "abcd" }));
vi.mock("../lib/attachmentUpload", () => ({
  prepareTurnAttachments: () => Effect.succeed({ status: "ready", attachments: [] }),
}));
vi.mock("./composer-attachment-uploads", () => ({}));
vi.mock("./git", () => ({}));
vi.mock("../lib/modelOptions", () => ({
  isModelSelectionUnavailable: () => true,
  describeUnavailableModelSelection: () => ({
    title: "Model unavailable",
    detail: "Choose another model.",
  }),
}));
vi.mock("./projects", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentProjects: { projectsAtom: Atom.make([]) } };
});
vi.mock("./shell", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentShell: { stateValueAtom: () => Atom.make({ status: "live" }) } };
});
vi.mock("./workspace", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    workspaceConnections: {
      environmentsAtom: Atom.make([{ environmentId: "secondary", connectionState: "connected" }]),
    },
  };
});
vi.mock("./server", async () => {
  const { Atom } = await import("effect/reactivity");
  const config = { providers: [], environment: { capabilities: {} } };
  return {
    serverEnvironment: { configValueAtom: () => Atom.make(config) },
    environmentServerConfigsAtom: Atom.make(new Map([["secondary", config]])),
  };
});
vi.mock("./session", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentSession: { sessionStateAtom: () => Atom.make(true) },
    sessionHasScope: () => true,
    readEnvironmentScope: () => true,
  };
});
vi.mock("./threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentThreadShells: { threadShellsAtom: Atom.make([]) },
    environmentThreadDetails: { stateAtom: () => Atom.make(null) },
    threadEnvironment: { startTurn: { label: "start", run: startTurn } },
  };
});

function task(id: string, agentPersonaId?: string) {
  return {
    environmentId: EnvironmentId.make("secondary"),
    threadId: ThreadId.make("agent-thread"),
    messageId: MessageId.make(id),
    commandId: CommandId.make(id),
    text: "Review the release",
    attachments: [],
    createdAt: "2026-08-24T12:00:00.000Z",
    modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "opus" },
    creation: {
      projectId: ProjectId.make("project"),
      projectCwd: "/repo",
      workspaceMode: "local",
      branch: null,
      worktreePath: null,
      ...(agentPersonaId === undefined ? {} : { agentPersonaId }),
    },
  } satisfies QueuedThreadMessage;
}

it("round-trips a queued saved agent and still reads earlier tasks without one", () => {
  const message = task("saved", "critic");
  expect(decodeQueuedThreadMessage(encodeQueuedThreadMessage(message))).toEqual(message);
  expect(
    decodeQueuedThreadMessage(encodeQueuedThreadMessage(task("earlier"))).creation,
  ).not.toHaveProperty("agentPersonaId");
});

it.effect("reselects a rejected task's saved agent on its restored draft", () => {
  const message = task("rejected", "critic");
  const draftKey = `new-task:restored-${message.messageId}`;
  return Effect.gen(function* () {
    yield* Effect.promise(() => threadOutboxManager.enqueue(message));
    expect(yield* restoreRejectedQueuedMessage(message, "rejected by server")).toBe("restored");
    expect(readDraftAgentPersonaId(draftKey)).toBe("critic");
  }).pipe(Effect.ensuring(Effect.sync(() => clearDraftAgent(draftKey))));
});

it.effect(
  "opens a rejected saved-agent task from Edit task with its text, project and agent",
  () => {
    const message = task("edit", "luna-helper");
    const editTaskKey = restoredNewTaskDraftKey(message.messageId);
    return Effect.gen(function* () {
      yield* Effect.promise(() => threadOutboxManager.enqueue(message));
      expect(
        yield* restoreRejectedQueuedMessage(message, "Model turned off for this project"),
      ).toBe("restored");
      yield* Effect.promise(() => recoverFailedThreadDraft(message));
      expect(getComposerDraftSnapshot(editTaskKey)).toMatchObject({
        text: message.text,
        project: { environmentId: message.environmentId, projectId: message.creation.projectId },
      });
      expect(readDraftAgentPersonaId(editTaskKey)).toBe("luna-helper");
    }).pipe(Effect.ensuring(Effect.sync(() => clearDraftAgent(editTaskKey))));
  },
);

it("launches on the agent's route when the draft's earlier model is turned off", async () => {
  startTurn.mockReturnValue(Effect.succeed({}));
  await threadOutboxManager.enqueue(task("launch", "luna-helper"));
  const settled = Promise.withResolvers<void>();
  const release = appAtomRegistry.subscribe(dispatchingQueuedMessageIdsAtom, (ids) => {
    if (Object.keys(ids).length === 0) settled.resolve();
  });
  const delivery = createThreadOutboxDelivery();
  try {
    await settled.promise;
    expect(startTurn).toHaveBeenCalledOnce();
    expect(startTurn.mock.calls[0]?.[1].input.bootstrap.createThread).toMatchObject({
      agentPersona: { personaId: "luna-helper" },
    });
    expect(
      Object.values(appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom)).flat(),
    ).toEqual([]);
  } finally {
    delivery.dispose();
    release();
  }
});
