import { type KnownConnectionAccess } from "@t3tools/client-runtime/j5/sharing";
import { ThreadId } from "@t3tools/contracts";
import type { HeldPersonLevel } from "@t3tools/contracts/j5";
import { describe, expect, it } from "vite-plus/test";

import { addProjectOffered } from "./upstreamDoors.logic";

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
});

describe("upstream's doors for a person the server has placed", () => {
  it("withholds Add project only when no server lets them add one", () => {
    expect(addProjectOffered([THREAD_COLLABORATOR])).toBe(false);
    expect(addProjectOffered([THREAD_COLLABORATOR, SERVER_COLLABORATOR])).toBe(true);
    expect(addProjectOffered([THREAD_COLLABORATOR, NOT_ANSWERED])).toBe(true);
  });
});
