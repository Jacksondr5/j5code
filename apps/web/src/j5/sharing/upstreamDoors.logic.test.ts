import {
  isOwnerAccess,
  type KnownConnectionAccess,
  sharingAllowsOperate,
  writesWholeServer,
  threadLevelFor,
} from "@t3tools/client-runtime/j5/sharing";
import { ThreadId } from "@t3tools/contracts";
import type { HeldPersonLevel } from "@t3tools/contracts/j5";
import { describe, expect, it } from "vite-plus/test";

import { addProjectOffered, workflowsWithheldOn } from "./upstreamDoors.logic";

const person = (
  levels: ReadonlyArray<HeldPersonLevel>,
  flags: { readonly wide?: boolean; readonly owner?: boolean } = {},
): KnownConnectionAccess => ({
  kind: "person",
  personId: "person-1",
  name: "Morgan",
  firstOwner: false,
  levels,
  wide: flags.wide ?? false,
  owner: flags.owner ?? false,
  retiredLinks: null,
});

// A server that runs T3 Code, or has not answered yet, reports no access at all.
const NOT_ANSWERED: KnownConnectionAccess = null;
const SERVICE: KnownConnectionAccess = { kind: "service" };
const OWNER = person([{ scope: { kind: "server" }, level: "owner" }], { wide: true, owner: true });
const SERVER_COLLABORATOR = person([{ scope: { kind: "server" }, level: "collaborator" }], {
  wide: true,
});
const THREAD_COLLABORATOR = person([
  { scope: { kind: "thread", threadId: ThreadId.make("thread-1") }, level: "collaborator" },
]);

describe("upstream's doors on a server that has no people, or a session that is no person's", () => {
  it("offers Add project, and with no server at all", () => {
    expect(addProjectOffered([NOT_ANSWERED])).toBe(true);
    expect(addProjectOffered([SERVICE])).toBe(true);
    expect(addProjectOffered([])).toBe(true);
  });

  it("never counts such a server among those that keep their workflows back", () => {
    // `workflowsWithheldEnvironmentIds` holds a server only when it is known to keep them back.
    expect(writesWholeServer(NOT_ANSWERED)).toBe(true);
    expect(writesWholeServer(SERVICE)).toBe(true);
    expect(workflowsWithheldOn({ asked: "a", connected: ["a"], withheld: new Set() })).toBeNull();
    expect(workflowsWithheldOn({ asked: null, connected: ["a"], withheld: new Set() })).toBeNull();
  });

  it("reads the person as an Owner, for worktree layout approval and a linked machine's thread", () => {
    expect(isOwnerAccess(NOT_ANSWERED)).toBe(true);
    expect(isOwnerAccess(SERVICE)).toBe(true);
  });

  it("lets them write to a thread, for the feedback card and a thread's repositories", () => {
    expect(sharingAllowsOperate({ access: NOT_ANSWERED, level: null })).toBe(true);
    expect(sharingAllowsOperate({ access: SERVICE, level: threadLevelFor(SERVICE, null) })).toBe(
      true,
    );
  });
});

describe("upstream's doors for a person the server has placed", () => {
  it("withholds Add project only when no server lets them add one", () => {
    expect(addProjectOffered([THREAD_COLLABORATOR])).toBe(false);
    expect(addProjectOffered([THREAD_COLLABORATOR, SERVER_COLLABORATOR])).toBe(true);
    expect(addProjectOffered([THREAD_COLLABORATOR, NOT_ANSWERED])).toBe(true);
  });

  it("names the server whose workflows they are kept from", () => {
    const withheld = new Set(["a"]);
    expect(writesWholeServer(THREAD_COLLABORATOR)).toBe(false);
    expect(workflowsWithheldOn({ asked: "a", connected: ["a", "b"], withheld })).toBe("a");
    expect(workflowsWithheldOn({ asked: "b", connected: ["a", "b"], withheld })).toBeNull();
    // With none named, only when every connected server keeps them out.
    expect(workflowsWithheldOn({ asked: null, connected: ["a", "b"], withheld })).toBeNull();
    expect(workflowsWithheldOn({ asked: null, connected: ["a"], withheld })).toBe("a");
    expect(workflowsWithheldOn({ asked: null, connected: [], withheld })).toBeNull();
  });

  it("takes worktree layout approval and linked threads from anyone but an Owner", () => {
    expect(isOwnerAccess(OWNER)).toBe(true);
    expect(isOwnerAccess(SERVER_COLLABORATOR)).toBe(false);
  });

  it("keeps a Viewer of a thread from answering in it", () => {
    expect(sharingAllowsOperate({ access: THREAD_COLLABORATOR, level: "viewer" })).toBe(false);
    expect(sharingAllowsOperate({ access: THREAD_COLLABORATOR, level: "collaborator" })).toBe(true);
  });
});
