import { ProviderInstanceId, RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  readExpandedSpawnParents,
  resolveSpawnedChildQuickArchive,
  STALE_CHILD_ARCHIVE_MS,
  writeExpandedSpawnParents,
  type SpawnedChildQuickArchiveThread,
} from "./spawnedChildren.logic";

describe("spawned children expansion", () => {
  it("remembers expansion per parent and tolerates broken or missing storage", () => {
    const backing = new Map<string, string>();
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
    };
    writeExpandedSpawnParents(storage, new Set(["captain"]));
    expect([...readExpandedSpawnParents(storage)]).toEqual(["captain"]);
    backing.set("j5:sidebar:spawned-children:expanded", "{not json");
    expect(readExpandedSpawnParents(storage).size).toBe(0);
    expect(readExpandedSpawnParents(undefined).size).toBe(0);
  });
});

const UPDATED_AT = "2026-10-01T12:00:00.000Z";
const UPDATED_MS = Date.parse(UPDATED_AT);
const QUESTION_AT = "2026-10-01T06:00:00.000Z";
const QUESTION_MS = Date.parse(QUESTION_AT);

const makeThread = (
  overrides: Partial<SpawnedChildQuickArchiveThread> = {},
): SpawnedChildQuickArchiveThread => ({
  hasActionableProposedPlan: false,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  interactionMode: "default",
  latestRun: null,
  pendingBackgroundTasks: [],
  pendingGuestMessageCount: 0,
  pendingSubagentRequest: null,
  pendingUserInputAt: null,
  runtime: null,
  updatedAt: UPDATED_AT,
  ...overrides,
});

const makeRuntime = (
  status: NonNullable<SpawnedChildQuickArchiveThread["runtime"]>["status"],
  activeRunId: RunId | null = null,
): NonNullable<SpawnedChildQuickArchiveThread["runtime"]> => ({
  status,
  activeRunId,
  providerInstanceId: ProviderInstanceId.make("claudeAgent"),
  providerName: "Claude",
  lastError: null,
  updatedAt: UPDATED_AT,
});

describe("resolveSpawnedChildQuickArchive", () => {
  const solo = { seat: null };
  const crewSeat = {
    seat: { crewInstanceId: "crew:1", crewName: "Review Pair", seat: "critic" },
  };

  it("allows quick-archiving idle, completed, failed, interrupted, and cancelled solo peer agents", () => {
    expect(resolveSpawnedChildQuickArchive(solo, makeThread())).toEqual({ kind: "available" });
    for (const status of ["idle", "completed", "failed", "interrupted", "cancelled"] as const) {
      expect(
        resolveSpawnedChildQuickArchive(solo, makeThread({ runtime: makeRuntime(status) })),
      ).toEqual({ kind: "available" });
    }
  });

  it("never offers quick-archive on Crew seats", () => {
    expect(resolveSpawnedChildQuickArchive(crewSeat, makeThread())).toEqual({
      kind: "unavailable",
    });
  });

  it("never offers quick-archive while active, waiting on checkpoint/delegates, or held by background work", () => {
    for (const status of ["preparing", "starting", "running", "queued", "waiting"] as const) {
      expect(
        resolveSpawnedChildQuickArchive(solo, makeThread({ runtime: makeRuntime(status) })),
      ).toEqual({ kind: "unavailable" });
    }
    expect(
      resolveSpawnedChildQuickArchive(
        solo,
        makeThread({ hasPendingUserInput: true, runtime: makeRuntime("waiting") }),
      ),
    ).toEqual({ kind: "unavailable" });
    expect(
      resolveSpawnedChildQuickArchive(
        solo,
        makeThread({
          pendingBackgroundTasks: [
            {
              taskId: "bg-1",
              kind: "command",
              awaited: true,
              command: "pnpm test",
            },
          ],
        }),
      ),
    ).toEqual({ kind: "unavailable" });
  });

  it("keeps approvals, guest requests, subagent requests, and proposed plans out of quick-archive", () => {
    expect(
      resolveSpawnedChildQuickArchive(solo, makeThread({ hasPendingApprovals: true })),
    ).toEqual({ kind: "unavailable" });
    expect(
      resolveSpawnedChildQuickArchive(solo, makeThread({ pendingSubagentRequest: "approval" })),
    ).toEqual({ kind: "unavailable" });
    expect(
      resolveSpawnedChildQuickArchive(solo, makeThread({ pendingSubagentRequest: "user_input" })),
    ).toEqual({ kind: "unavailable" });
    expect(
      resolveSpawnedChildQuickArchive(solo, makeThread({ pendingGuestMessageCount: 1 })),
    ).toEqual({ kind: "unavailable" });
    expect(
      resolveSpawnedChildQuickArchive(
        solo,
        makeThread({
          interactionMode: "plan",
          hasActionableProposedPlan: true,
          latestRun: {
            runId: RunId.make("run:1"),
            assistantMessageId: null,
            status: "completed",
            requestedAt: UPDATED_AT,
            startedAt: UPDATED_AT,
            completedAt: UPDATED_AT,
          },
        }),
      ),
    ).toEqual({ kind: "unavailable" });
  });

  it("defers quick-archive for direct pending questions for 24 hours from pendingUserInputAt or updatedAt", () => {
    expect(
      resolveSpawnedChildQuickArchive(
        solo,
        makeThread({
          hasPendingUserInput: true,
          pendingUserInputAt: QUESTION_AT,
          runtime: makeRuntime("completed"),
        }),
      ),
    ).toEqual({ kind: "after", deadlineMs: QUESTION_MS + STALE_CHILD_ARCHIVE_MS });
    expect(
      resolveSpawnedChildQuickArchive(
        solo,
        makeThread({
          hasPendingUserInput: true,
          pendingUserInputAt: null,
          runtime: makeRuntime("completed"),
        }),
      ),
    ).toEqual({ kind: "after", deadlineMs: UPDATED_MS + STALE_CHILD_ARCHIVE_MS });
  });
});
