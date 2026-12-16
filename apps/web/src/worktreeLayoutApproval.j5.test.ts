import {
  AuthFilesystemReadScope,
  AuthTerminalOperateScope,
  EnvironmentId,
  ProjectId,
  type WorktreeLayoutCommand,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

const environmentId = EnvironmentId.make("environment:layout");
const projectId = ProjectId.make("project:layout");
const create: WorktreeLayoutCommand = {
  kind: "create",
  command: "./scripts/new-workspace.sh",
  approved: false,
};

const state = vi.hoisted(() => ({ approved: [] as unknown[] }));

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: (async (_registry: unknown, command: string, value: { input: unknown }) => {
    if (command === "read") return { _tag: "Success", value: { commands: [create] } };
    state.approved.push(value.input);
    return { _tag: "Success", value: { commands: [] } };
  }) as never,
}));
vi.mock(
  import("./state/filesystem"),
  () =>
    ({
      filesystemEnvironment: { readLayoutCommands: "read", approveLayoutCommands: "approve" },
    }) as never,
);
// The device may do everything: only the person's level differs between the cases below.
vi.mock(
  import("./state/session"),
  () =>
    ({
      readEnvironmentScope: (_: EnvironmentId, scope: string) =>
        scope === AuthFilesystemReadScope || scope === AuthTerminalOperateScope,
    }) as never,
);
vi.mock(
  import("./state/presentation"),
  () => ({ environmentPresentations: { serverConfigsAtom: "server-configs" } }) as never,
);
vi.mock(
  import("./rpc/atomRegistry"),
  () => ({ appAtomRegistry: { get: () => new Map([[environmentId, {}]]) } }) as never,
);

import { provideServerOwner } from "./j5/sharing/serverOwner";
import {
  ensureWorktreeLayoutApproved,
  readWorktreeLayoutApprovalState,
  respondToWorktreeLayoutApproval,
  subscribeWorktreeLayoutApprovalHost,
} from "./worktreeLayoutApproval";

const ensure = () =>
  ensureWorktreeLayoutApproved({ environmentId, projectId, projectTitle: "Shop" });

it("asks for approval where the server reports no people, as upstream does", async () => {
  state.approved = [];
  // Nothing provided: a server that runs T3 Code, has not answered, or a session no person's.
  const unmount = subscribeWorktreeLayoutApprovalHost(() => {});
  const outcome = ensure();
  await vi.waitFor(() => expect(readWorktreeLayoutApprovalState().open).toBe(true));
  respondToWorktreeLayoutApproval(readWorktreeLayoutApprovalState().request!.id, true);
  await expect(outcome).resolves.toEqual({ status: "proceed" });
  expect(state.approved).toHaveLength(1);
  unmount();
});

it("tells someone who is not an Owner to ask one, and shows them nothing to approve", async () => {
  state.approved = [];
  provideServerOwner(() => false);
  try {
    await expect(ensure()).resolves.toEqual({
      status: "blocked",
      message:
        "This project sets up worktrees with its own command, which nobody has approved as it is written now. Ask an Owner of this server to approve it.",
    });
    expect(readWorktreeLayoutApprovalState().open).toBe(false);
    expect(state.approved).toEqual([]);
  } finally {
    provideServerOwner(() => true);
  }
});
