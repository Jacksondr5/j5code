import {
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

function tool(id: string, ordinal: number, output: unknown = { result: { content: [] } }) {
  return projected(
    {
      id: TurnItemId.make(id),
      threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed",
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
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
];

function shape(feed: ReadonlyArray<ThreadFeedEntry>) {
  return feed.map((entry) =>
    entry.type === "activity-group" ? `tools: ${entry.activities.length}` : entry.type,
  );
}

it.each([
  [false, ["tools: 2", "mcp-app", "tools: 1"]],
  [true, ["tools: 3"]],
] as const)("hideMcpApps %j builds the feed %j", (hideMcpApps, expected) => {
  expect(shape(buildThreadFeed(rows, { hideMcpApps }))).toEqual(expected);
});

it("rebuilds a cached feed when the setting changes", () => {
  const cache = createThreadFeedCache();
  expect(shape(buildThreadFeed(rows, { cache }))).toEqual(["tools: 2", "mcp-app", "tools: 1"]);
  expect(shape(buildThreadFeed(rows, { cache, hideMcpApps: true }))).toEqual(["tools: 3"]);
  expect(shape(buildThreadFeed(rows, { cache }))).toEqual(["tools: 2", "mcp-app", "tools: 1"]);
});
