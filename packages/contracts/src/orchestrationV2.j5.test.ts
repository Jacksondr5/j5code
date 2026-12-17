import { expect, it } from "@effect/vitest";
import { ThreadId } from "./index.ts";
import { withMessageSenderNote } from "./orchestrationV2.ts";

it("keeps a delivery's envelope as its only sender line", () => {
  const text = "[Cross-agent message from agent:a in project p]\n\nHi";
  expect(
    withMessageSenderNote(
      { createdBy: "agent", creationSource: "mcp", senderThreadId: ThreadId.make("t") },
      text,
    ),
  ).toBe(text);
});
