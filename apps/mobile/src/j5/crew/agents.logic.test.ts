import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { SpawnedChild } from "@t3tools/contracts/j5";
import { expect, it } from "vite-plus/test";

import {
  v2Now,
  v2ThreadShell,
} from "../../../../../packages/client-runtime/src/state/orchestrationV2TestFixtures";
import { agentRows, agentTarget } from "./agents.logic";

it("opens a hosted seat only on its connected host, even when the Captain has a matching local id", () => {
  const captain = EnvironmentId.make("captain");
  const environmentId = EnvironmentId.make("host");
  const host = {
    environmentId,
    machine: "Host",
    threadId: v2ThreadShell.id,
    notStarted: false,
    shell: v2ThreadShell,
    readAt: "2026-06-20T00:00:00.000Z",
    goneAt: null,
  };
  const child: SpawnedChild = {
    threadId: ThreadId.make("placement"),
    participantId: "agent:placement",
    seat: { crewInstanceId: "crew", crewName: "Review", seat: "reader" },
  };
  const connections = new Map([[environmentId, {}]]);
  const [remote] = agentRows([{ ...child, host }], () => null);
  expect(remote?.thread?.title).toBe(v2ThreadShell.title);
  expect(agentTarget(captain, remote!, connections)).toEqual({
    environmentId,
    threadId: host.threadId,
  });
  expect(agentTarget(captain, remote!, new Map([[environmentId, null]]))).toBeNull();

  const local = { ...remote!.thread!, environmentId: captain, id: child.threadId };
  const [here] = agentRows([child], () => local);
  expect(agentTarget(captain, here!, new Map())).toEqual({
    environmentId: captain,
    threadId: child.threadId,
  });
  for (const missing of [
    { ...host, shell: null },
    { ...host, goneAt: host.readAt },
  ]) {
    const [row] = agentRows([{ ...child, host: missing }], () => local);
    expect(row?.thread).toBeUndefined();
    expect(agentTarget(captain, row!, connections)).toBeNull();
  }
  const archived = { ...host, shell: { ...host.shell, archivedAt: v2Now } };
  expect(agentRows([{ ...child, host: archived }], () => local)).toEqual([]);
});
