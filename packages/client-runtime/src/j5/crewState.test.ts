import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, RunId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  classifyCrewSeat,
  crewAgentStatus,
  crewHasRunningSeat,
  crewSeatThreadRef,
  formatCrewStateSummary,
  hostSeatThread,
  seatQuietLabel,
  seatRunLabel,
  summarizeCrewState,
  type CrewSeatThread,
} from "./crewState.ts";
import { v2ThreadShell } from "../state/orchestrationV2TestFixtures.ts";

const seat = (overrides: Partial<CrewSeatThread> = {}): CrewSeatThread => ({
  runtime: { status: "idle" },
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  updatedAt: "2026-09-14T10:00:00.000Z",
  ...overrides,
});

describe("crew state", () => {
  it.each(["running", "waiting"] as const)(
    "shows a %s native question as needs you while retaining Stop crew",
    (status) => {
      const waiting = seat({ runtime: { status }, hasPendingUserInput: true });
      const summary = summarizeCrewState([waiting]);
      expect(classifyCrewSeat(waiting)).toBe("needs-you");
      expect(summary.counts["needs-you"]).toBe(1);
      expect(summary.counts.running).toBe(0);
      expect(formatCrewStateSummary(summary)).toBe("1 needs you");
      expect(crewHasRunningSeat(summary)).toBe(true);
      expect(classifyCrewSeat({ ...waiting, archivedAt: "2026-10-19T12:00:00.000Z" })).toBe(
        "archived",
      );
      expect(classifyCrewSeat({ ...waiting, runtime: { status: "failed" } })).toBe("failed");
    },
  );

  it("classifies each seat from measured facts in precedence order", () => {
    expect(classifyCrewSeat(undefined)).toBe("unknown");
    expect(classifyCrewSeat(seat({ archivedAt: "2026-09-14T09:00:00.000Z" }))).toBe("archived");
    expect(
      classifyCrewSeat(seat({ runtime: { status: "running" }, hasPendingApprovals: true })),
    ).toBe("running");
    // A seat whose last run failed is said so, ahead of anything it may still owe the person.
    expect(
      classifyCrewSeat(seat({ runtime: { status: "failed" }, hasPendingApprovals: true })),
    ).toBe("failed");
    expect(classifyCrewSeat(seat({ hasPendingUserInput: true, settledAt: "x" }))).toBe("needs-you");
    expect(classifyCrewSeat(seat({ settledAt: "2026-09-14T09:30:00.000Z" }))).toBe("settled");
    expect(classifyCrewSeat(seat({ settledOverride: "settled" }))).toBe("settled");
    // A user who reopened a settled seat made it active again.
    expect(classifyCrewSeat(seat({ settledOverride: "active", settledAt: "x" }))).toBe("idle");
    expect(classifyCrewSeat(seat())).toBe("idle");
  });

  it("reads a seat on another machine from what its host last showed", () => {
    const host = {
      environmentId: "environment:mac",
      machine: "Mac",
      threadId: v2ThreadShell.id,
      notStarted: false,
      readAt: "2026-06-20T00:00:05.000Z",
      goneAt: null,
      shell: {
        ...v2ThreadShell,
        status: "running" as const,
        latestRunId: RunId.make("run-remote"),
        activeRunId: RunId.make("run-remote"),
        activityRunStatus: undefined,
      },
    };
    expect(classifyCrewSeat(hostSeatThread(host))).toBe("running");
    // Not read yet: no facts, so unknown, never idle.
    expect(classifyCrewSeat(hostSeatThread({ ...host, shell: null }))).toBe("unknown");
    // No longer followed (its link or thread ended there): it may still run there, so unknown.
    expect(classifyCrewSeat(hostSeatThread({ ...host, goneAt: "2026-06-20T00:01:00.000Z" }))).toBe(
      "unknown",
    );
    // Its host's person archived it there: archived as a local seat reads, its thread still there.
    const archived = hostSeatThread({
      ...host,
      shell: { ...host.shell, archivedAt: DateTime.makeUnsafe("2026-06-20T00:02:00.000Z") },
    });
    expect(classifyCrewSeat(archived)).toBe("archived");
    expect(archived?.archivedAt).toBeTruthy();
    expect(
      classifyCrewSeat(hostSeatThread({ ...host, notStarted: true, shell: v2ThreadShell })),
    ).toBe("not-started");
  });

  it("opens a seat on another machine on its host, and one with no facts nowhere", () => {
    const captainEnvironment = EnvironmentId.make("environment:captain");
    const host = {
      environmentId: "environment:mac",
      machine: "Mac",
      threadId: v2ThreadShell.id,
      notStarted: false,
      readAt: "2026-06-20T00:00:05.000Z",
      goneAt: null,
      shell: v2ThreadShell,
    };
    expect(crewSeatThreadRef(captainEnvironment, { threadId: v2ThreadShell.id, host })).toEqual({
      environmentId: "environment:mac",
      threadId: v2ThreadShell.id,
    });
    expect(
      crewSeatThreadRef(captainEnvironment, { threadId: "thread:here", host: undefined }),
    ).toEqual({ environmentId: captainEnvironment, threadId: "thread:here" });
    // Not read yet, or no longer followed: like the sidebar, there is no thread to open.
    expect(
      crewSeatThreadRef(captainEnvironment, {
        threadId: v2ThreadShell.id,
        host: { ...host, shell: null },
      }),
    ).toBeNull();
    expect(
      crewSeatThreadRef(captainEnvironment, {
        threadId: v2ThreadShell.id,
        host: { ...host, goneAt: "2026-06-20T00:01:00.000Z" },
      }),
    ).toBeNull();
    expect(crewSeatThreadRef(captainEnvironment, { threadId: null, host: undefined })).toBeNull();
  });

  it("counts not-started seats separately and treats lifecycle overrides like idle seats", () => {
    const waiting = seat({ notStarted: true });
    expect(classifyCrewSeat(waiting)).toBe("not-started");
    expect(classifyCrewSeat(seat())).toBe("idle");
    expect(formatCrewStateSummary(summarizeCrewState([waiting, seat()]))).toBe("1 not started");
    expect(crewHasRunningSeat(summarizeCrewState([waiting]))).toBe(false);
    expect(classifyCrewSeat({ ...waiting, archivedAt: "2026-10-27" })).toBe("archived");
    expect(classifyCrewSeat({ ...waiting, settledOverride: "settled" })).toBe("settled");
    expect(classifyCrewSeat({ ...waiting, settledOverride: "active" })).toBe("not-started");
    expect(classifyCrewSeat({ ...waiting, runtime: { status: "running" } })).toBe("running");
  });

  it("summarizes a Crew and formats only the states worth saying", () => {
    const summary = summarizeCrewState([
      seat({ runtime: { status: "running" }, updatedAt: "2026-09-14T12:00:00.000Z" }),
      seat({ runtime: { status: "waiting" } }),
      seat({ runtime: { status: "failed" } }),
      seat({ hasPendingApprovals: true }),
      seat({ settledAt: "2026-09-14T09:30:00.000Z" }),
      seat(),
      undefined,
    ]);
    expect(summary.total).toBe(7);
    expect(summary.counts).toEqual({
      running: 2,
      failed: 1,
      "needs-you": 1,
      settled: 1,
      "not-started": 0,
      idle: 1,
      archived: 0,
      unknown: 1,
    });
    expect(summary.lastActivityAt).toBe("2026-09-14T12:00:00.000Z");
    expect(formatCrewStateSummary(summary)).toBe(
      "2 running · 1 failed · 1 needs you · 1 settled · 1 unknown",
    );
    expect(formatCrewStateSummary(summarizeCrewState([seat(), seat()]))).toBeNull();
    expect(crewHasRunningSeat(summary)).toBe(true);
    expect(
      crewHasRunningSeat(summarizeCrewState([seat(), seat({ hasPendingApprovals: true })])),
    ).toBe(false);
    expect(formatCrewStateSummary(summarizeCrewState([]))).toBeNull();
  });

  it("names how a seat's last run ended, and leaves live and unknown states to the row", () => {
    expect(seatRunLabel("failed")).toBe("Failed");
    expect(seatRunLabel("interrupted")).toBe("Interrupted");
    expect(seatRunLabel("cancelled")).toBe("Interrupted");
    expect(seatRunLabel("completed")).toBe("Completed");
    expect(seatRunLabel("running")).toBeNull();
    expect(seatRunLabel("idle")).toBeNull();
    expect(seatRunLabel(undefined)).toBeNull();
  });

  it("reads Not started only for a seat that never ran, and how its run ended otherwise", () => {
    expect(seatQuietLabel({ notStarted: true })).toBe("Not started");
    expect(seatQuietLabel({ notStarted: true, runtime: { status: "idle" } })).toBe("Not started");
    expect(seatQuietLabel({ notStarted: true, runtime: { status: "failed" } })).toBe("Failed");
    expect(seatQuietLabel({ notStarted: true, runtime: { status: "interrupted" } })).toBe(
      "Interrupted",
    );
    expect(seatQuietLabel({ notStarted: false })).toBe("Idle");
    expect(seatQuietLabel({})).toBe("Idle");
  });

  it("gives a spawned agent's row its status, replacement first", () => {
    const asSeat = { isSeat: true, replacedBy: null };
    expect(
      crewAgentStatus(
        { isSeat: true, replacedBy: "beta" },
        seat({ runtime: { status: "running" } }),
      ),
    ).toEqual({ tone: "stopped", label: "Replaced by beta" });
    expect(crewAgentStatus(asSeat, seat({ runtime: { status: "running" } }))).toEqual({
      tone: "working",
      label: "Working",
    });
    expect(crewAgentStatus(asSeat, seat({ notStarted: true }))).toEqual({
      tone: "stopped",
      label: "Not started",
    });
    expect(crewAgentStatus(asSeat, seat({ runtime: { status: "completed" } }))).toEqual({
      tone: "completed",
      label: "Completed",
    });
    expect(crewAgentStatus(asSeat, seat({ runtime: { status: "interrupted" } }))).toEqual({
      tone: "stopped",
      label: "Interrupted",
    });
    expect(crewAgentStatus(asSeat, undefined)).toEqual({ tone: "stopped", label: "Unknown" });
    // A solo agent's quiet state stays "Idle"; only seats say how their last run ended.
    expect(
      crewAgentStatus(
        { isSeat: false, replacedBy: null },
        seat({ runtime: { status: "completed" } }),
      ),
    ).toEqual({ tone: "stopped", label: "Idle" });
  });
});
