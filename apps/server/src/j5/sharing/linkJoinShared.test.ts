import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, type OrchestrationV2Command } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { Access } from "./Access.ts";
import * as PersonAccess from "./PersonAccess.ts";
import { SharedConversation } from "./SharedConversation.ts";
import { thread } from "./test-support/accessHarness.ts";
import { conversationLayer } from "./test-support/conversationHarness.ts";

/**
 * A person is given a level through the access core, as an invitation's sign-in gives it, so the
 * shared-thread write hook records the thread shared as they join, before they or anyone else
 * writes to it (Shared conversations AC6).
 */

it.effect("a person brought in as a Collaborator on a thread makes it shared as they join", () =>
  Effect.gen(function* () {
    const people = yield* PersonAccess.PersonAccess;
    const sql = yield* SqlClient.SqlClient;
    const owner = yield* people.firstOwner;
    yield* people.setName({ personId: owner.personId, displayName: "Jackson" });
    const threadId = yield* thread("thread:invited");
    const joined = yield* people.createPerson({ displayName: "Priya" });
    yield* (yield* Access).setLevel({
      personId: joined.personId,
      scope: { kind: "thread", threadId },
      level: "collaborator",
    });

    const recorded = yield* sql<{ readonly thread_id: string }>`
      SELECT thread_id FROM j5_a2a_shared_thread WHERE thread_id = ${threadId}
    `;
    assert.lengthOf(recorded, 1);

    const priya = (yield* people.listPeople).find(
      (record) => record.person.displayName === "Priya",
    )!.person.personId;
    const admitted = (yield* (yield* SharedConversation).dispatch(
      priya,
      {
        type: "message.dispatch",
        commandId: CommandId.make("command:first"),
        threadId,
        messageId: MessageId.make("message:first"),
        text: "Hello.",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "start_immediately" },
      } as unknown as OrchestrationV2Command,
      Effect.succeed,
    )) as { readonly text: string };
    assert.include(admitted.text, "Who can write: Jackson (owner), Priya (collaborator).");
    assert.isTrue(admitted.text.endsWith("[Message from Priya (collaborator)]\n\nHello."));
  }).pipe(Effect.provide(conversationLayer)),
);
