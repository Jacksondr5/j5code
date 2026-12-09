import {
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import {
  buildThreadFeed,
  createThreadFeedCache,
  type ThreadFeedEntry,
} from "../../lib/threadActivity";

const threadId = ThreadId.make("thread");
const runId = RunId.make("ticket-run");
const at = DateTime.makeUnsafe("2026-12-06T00:00:00Z");

function projected(item: OrchestrationV2TurnItem, position: number) {
  return {
    position,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  } satisfies OrchestrationV2ProjectedTurnItem;
}

function base(id: string, ordinal: number) {
  return {
    id: TurnItemId.make(id),
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
  };
}

function tool(id: string, ordinal: number, output: unknown = { result: { content: [] } }) {
  return projected(
    {
      ...base(id, ordinal),
      type: "dynamic_tool",
      toolName: `acme-tickets.${id}`,
      input: {},
      output,
    },
    ordinal,
  );
}

const app = {
  attachmentId: "ticket-card",
  server: "acme-tickets",
  tool: "getTicket",
  resourceUri: "ui://acme/ticket.html",
};

const rows = [
  tool("listTickets", 0),
  tool("getTicket", 1, { t3McpApp: app, result: { content: [] } }),
  tool("closeTicket", 2),
  projected(
    {
      ...base("reply", 3),
      type: "assistant_message",
      messageId: MessageId.make("reply"),
      text: "ACME-101 is open.",
      streaming: false,
    },
    3,
  ),
];

const inline = ["tools: 2", "mcp-app", "tools: 1", "message"];
const off = ["tools: 3", "message"];

function shape(feed: ReadonlyArray<ThreadFeedEntry>) {
  return feed.map((entry) =>
    entry.type === "activity-group" ? `tools: ${entry.activities.length}` : entry.type,
  );
}

it.each([
  [false, inline],
  [true, off],
] as const)("hideMcpApps %j builds the feed %j", (hideMcpApps, expected) => {
  expect(shape(buildThreadFeed(rows, { hideMcpApps }))).toEqual(expected);
});

// The reply closes the tool group, so an unchanged rebuild reuses the whole feed as its prefix.
it("rebuilds a cached feed only when the setting changes", () => {
  const cache = createThreadFeedCache();
  expect(shape(buildThreadFeed(rows, { cache, hideMcpApps: true }))).toEqual(off);
  expect(shape(buildThreadFeed(rows, { cache, hideMcpApps: true }))).toEqual(off);
  expect(shape(buildThreadFeed(rows, { cache }))).toEqual(inline);
  expect(shape(buildThreadFeed(rows, { cache, hideMcpApps: true }))).toEqual(off);
});
