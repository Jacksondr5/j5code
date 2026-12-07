import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveMessagesTimelineRows } from "../../components/chat/MessagesTimeline.logic";
import type { TimelineEntry } from "../../session-logic";
import { readMcpAppDisplay, visibleTimelineEntries } from "./mcpAppDisplay.logic";

const at = "2026-12-06T00:00:00Z";
const runId = RunId.make("ticket-run");

function tool(id: string): TimelineEntry {
  return {
    kind: "work",
    id,
    createdAt: at,
    entry: {
      id,
      runId,
      createdAt: at,
      label: "Acme Tickets · getTicket",
      tone: "tool",
      toolLifecycleStatus: "completed",
    },
  };
}

const app: TimelineEntry = {
  kind: "mcp-app",
  id: "mcp-app:first",
  createdAt: at,
  runId,
  sourceThreadId: ThreadId.make("thread"),
  itemId: TurnItemId.make("first"),
  revision: "1",
  mcpApp: {
    attachmentId: "ticket-card",
    server: "acme-tickets",
    tool: "getTicket",
    resourceUri: "ui://acme/ticket.html",
  },
};

function rowsFor(entries: TimelineEntry[]) {
  return deriveMessagesTimelineRows({
    timelineEntries: entries,
    isWorking: false,
    expandedRunIds: new Set([runId]),
    turnDiffSummaries: [],
    supportsConversationRollback: false,
  }).flatMap((row) => {
    if (row.kind === "work") return [`tools: ${row.groupedEntries.length}`];
    if (row.kind === "work-toggle") return [`tools: ${row.hiddenCount}`];
    return row.kind === "turn-fold" ? [] : [row.kind];
  });
}

describe("visibleTimelineEntries", () => {
  it.each([
    ["inline", ["tools: 1", "mcp-app", "tools: 1"]],
    ["collapsed", ["tools: 1", "mcp-app", "tools: 1"]],
    ["off", ["tools: 2"]],
  ] as const)("%s builds rows %j", (display, rows) => {
    const entries = [tool("first"), app, tool("second")];
    expect(rowsFor(visibleTimelineEntries(entries, display))).toEqual(rows);
  });

  it("keeps the same array when nothing is dropped", () => {
    const entries = [tool("first")];
    expect(visibleTimelineEntries(entries, "off")).toBe(entries);
  });
});

it.each([null, "", "Collapsed", "hidden"])("reads stored %j as inline", (raw) => {
  expect(readMcpAppDisplay(raw)).toBe("inline");
});
