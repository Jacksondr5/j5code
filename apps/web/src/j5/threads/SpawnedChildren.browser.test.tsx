import "~/index.css";
import type { KnownConnectionAccess } from "@t3tools/client-runtime/j5/sharing";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import type { SpawnedChild } from "@t3tools/contracts/j5";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { ConfirmDialogHost } from "../../components/ConfirmDialogHost";
import { requestConfirmDialog, resetConfirmDialogForTests } from "../../confirmDialog";
import { archiveThreadWithPreflight, type ArchiveThreadOutcome } from "../a2a/archiveFlow";
import { act, fakeTimers, render } from "../../../test/render";

const state = vi.hoisted(() => ({
  children: [] as ReadonlyArray<SpawnedChild>,
  threads: [] as ReadonlyArray<EnvironmentThreadShell>,
  canOperate: true,
  access: null as KnownConnectionAccess,
  navigate: vi.fn(),
  onArchive: vi.fn(),
}));

vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: (() => state.navigate) as never,
}));
vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadShells: (() => state.threads) as never,
}));
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: (() => state.canOperate) as never,
}));
vi.mock(import("../sharing/access"), async (importOriginal) => ({
  ...(await importOriginal()),
  useConnectionAccess: (() => state.access) as never,
}));
vi.mock(import("../a2a/archiveFlowClient"), async (importOriginal) => ({
  ...(await importOriginal()),
  readArchivePreflight: (async () => ({
    facts: { state: "unregistered" },
    participantLabels: new Map(),
  })) as never,
}));
vi.mock(import("./SpawnedChildrenClient"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSpawnedChildren: (() => state.children) as never,
}));

import { SpawnedChildren } from "./SpawnedChildren";

const ENV_ID = EnvironmentId.make("env:test");
const PROJECT_ID = ProjectId.make("proj:test");
const PARENT_ID = ThreadId.make("thread:parent");
const NOW_ISO = "2026-10-03T12:00:00.000Z";

function makeShell(
  id: string,
  title: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: ENV_ID,
    id: ThreadId.make(id),
    projectId: PROJECT_ID,
    title,
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-4-6",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      sideChat: false,
    },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingUserInputAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 1,
    visibleItemCount: 1,
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    lastVisitedAt: null,
    titleRegeneration: null,
    pullRequests: [],
    linkedPullRequest: null,
    branchPullRequest: null,
    issues: [],
    autoSettleDisabledAt: null,
    source: {
      pendingRuntimeRequest: null,
    },
    ...overrides,
  } as EnvironmentThreadShell;
}

function setup() {
  state.children = [];
  state.threads = [];
  state.canOperate = true;
  state.access = null;
  state.navigate.mockReset();
  state.onArchive.mockReset();
  state.onArchive.mockResolvedValue({
    archived: true,
    ownDialogClosing: false,
  } satisfies ArchiveThreadOutcome);
  localStorage.clear();
}

const parentThread = makeShell(PARENT_ID, "00 Control");

async function expandGroup(screen: Awaited<ReturnType<typeof render>>, groupTestId: string) {
  const group = screen.container.querySelector(`[data-testid="${groupTestId}"]`);
  const toggle = group?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  expect(toggle).not.toBeNull();
  if (toggle?.getAttribute("aria-expanded") !== "true") {
    await userEvent.click(toggle!);
  }
}

it("reveals sibling Archive on hover, blocks click-through while archiving, supports keyboard focus recovery, and skips working or Crew rows", async () => {
  setup();
  using _clock = fakeTimers({ now: new Date(NOW_ISO) });

  const idleChild = makeShell("child:idle", "JIT Custom Limits meeting prep", {
    updatedAt: "2026-10-01T12:00:00.000Z",
  });
  const workingChild = makeShell("child:working", "Plan the D3 secure message migration", {
    updatedAt: NOW_ISO,
    runtime: {
      status: "running",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      providerName: "Claude",
      lastError: null,
      updatedAt: NOW_ISO,
    },
  });
  const crewChild = makeShell("child:crew", "critic", {
    updatedAt: "2026-10-01T12:00:00.000Z",
  });
  state.children = [
    { threadId: idleChild.id, participantId: "agent:idle", seat: null },
    { threadId: workingChild.id, participantId: "agent:working", seat: null },
    {
      threadId: crewChild.id,
      participantId: "agent:crew",
      seat: { crewInstanceId: "crew:1", crewName: "Review Pair", seat: "critic" },
    },
  ];
  state.threads = [parentThread, idleChild, workingChild, crewChild];

  let resolveArchive!: (outcome: ArchiveThreadOutcome) => void;
  state.onArchive.mockImplementation(
    () =>
      new Promise<ArchiveThreadOutcome>((resolve) => {
        resolveArchive = resolve;
      }),
  );

  await using screen = await render(
    <SpawnedChildren
      thread={parentThread}
      renamingThreadKey={null}
      onContextMenu={vi.fn()}
      onCommitRename={vi.fn()}
      onCancelRename={vi.fn()}
      onArchive={state.onArchive}
    />,
  );

  await expandGroup(screen, "spawned-group-agents");
  await expandGroup(screen, "spawned-group-crew:crew:1");

  const archiveButtons = screen.container.querySelectorAll<HTMLButtonElement>(
    'button[aria-label="Archive thread"]',
  );
  expect(archiveButtons).toHaveLength(1);
  const archiveButton = archiveButtons[0]!;
  const archiveWrapper = archiveButton.parentElement!;
  const idleItem = archiveButton.closest("li")!;
  const idleRowButton = idleItem.querySelector<HTMLButtonElement>(
    "button:not([data-quick-archive])",
  )!;
  const workingRowButton = screen.container.querySelector<HTMLButtonElement>(
    '[data-testid="spawned-group-agents"] li:first-child button',
  )!;

  // Sibling buttons (no nested interactive controls) and full accessible name with status.
  expect(idleRowButton.contains(archiveButton)).toBe(false);
  expect(idleRowButton.textContent).toContain("JIT Custom Limits meeting prep");
  expect(idleRowButton.textContent).toContain("Idle");

  const ageSpan = idleRowButton.querySelector<HTMLElement>(".tabular-nums")!;
  await expect.element(archiveWrapper).toHaveStyle({ opacity: "0" });
  await expect.element(ageSpan).toHaveStyle({ opacity: "1" });

  await userEvent.hover(idleItem);
  await expect.element(archiveWrapper).toHaveStyle({ opacity: "1" });
  await expect.element(ageSpan).toHaveStyle({ opacity: "0" });

  // Keyboard activation archives without opening the row, blocks repeat activation while in
  // flight, keeps focus on cancel, and moves focus to the sibling row when archiving commits.
  archiveButton.focus();
  await userEvent.keyboard("{Enter}");
  expect(state.onArchive).toHaveBeenCalledTimes(1);
  expect(state.onArchive).toHaveBeenCalledWith(
    { environmentId: ENV_ID, threadId: idleChild.id },
    idleChild.title,
  );
  expect(archiveButton.getAttribute("aria-disabled")).toBe("true");
  await userEvent.click(archiveButton, { force: true });
  expect(state.onArchive).toHaveBeenCalledTimes(1);
  expect(state.navigate).not.toHaveBeenCalled();

  await act(async () => {
    resolveArchive({ archived: false, ownDialogClosing: false });
  });
  expect(archiveButton.getAttribute("aria-disabled")).toBeNull();
  expect(document.activeElement).toBe(archiveButton);

  await userEvent.keyboard("{Enter}");
  expect(state.onArchive).toHaveBeenCalledTimes(2);
  await act(async () => {
    resolveArchive({ archived: true, ownDialogClosing: false });
  });
  expect(document.activeElement).toBe(workingRowButton);

  await userEvent.click(workingRowButton);
  expect(state.navigate).toHaveBeenCalledTimes(1);
});

it("does not pull focus back to the sidebar if the user moves focus while archiving", async () => {
  setup();
  const idleChild = makeShell("child:idle", "Idle peer");
  state.children = [{ threadId: idleChild.id, participantId: "agent:idle", seat: null }];
  state.threads = [parentThread, idleChild];

  let resolveArchive!: (outcome: ArchiveThreadOutcome) => void;
  state.onArchive.mockImplementation(
    () =>
      new Promise<ArchiveThreadOutcome>((resolve) => {
        resolveArchive = resolve;
      }),
  );

  await using screen = await render(
    <div>
      <button type="button" data-testid="outside-target">
        Outside
      </button>
      <SpawnedChildren
        thread={parentThread}
        renamingThreadKey={null}
        onContextMenu={vi.fn()}
        onCommitRename={vi.fn()}
        onCancelRename={vi.fn()}
        onArchive={state.onArchive}
      />
    </div>,
  );

  await expandGroup(screen, "spawned-group-agents");
  const archiveButton = screen.container.querySelector<HTMLButtonElement>(
    'button[aria-label="Archive thread"]',
  )!;
  const outsideButton = screen.container.querySelector<HTMLButtonElement>(
    '[data-testid="outside-target"]',
  )!;

  archiveButton.focus();
  await userEvent.keyboard("{Enter}");
  outsideButton.focus();
  await act(async () => {
    resolveArchive({ archived: true, ownDialogClosing: false });
  });
  expect(document.activeElement).toBe(outsideButton);
});

it("recovers focus to the sibling row when a real confirmation dialog closes after the archived row unmounts", async () => {
  setup();
  resetConfirmDialogForTests();

  const idleChild = makeShell("child:idle", "JIT Custom Limits meeting prep", {
    updatedAt: "2026-10-01T12:00:00.000Z",
  });
  const workingChild = makeShell("child:working", "Plan the D3 secure message migration", {
    updatedAt: NOW_ISO,
    runtime: {
      status: "running",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      providerName: "Claude",
      lastError: null,
      updatedAt: NOW_ISO,
    },
  });
  state.children = [
    { threadId: idleChild.id, participantId: "agent:idle", seat: null },
    { threadId: workingChild.id, participantId: "agent:working", seat: null },
  ];
  state.threads = [parentThread, idleChild, workingChild];

  let unmountArchivedRow!: () => Promise<void>;
  const handleArchive = (
    threadRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
    title: string,
  ) =>
    archiveThreadWithPreflight({
      threadRef,
      threadTitle: title,
      confirmThreadArchive: true,
      archiveThread: async (_target, opts) => {
        // Remove the archived row immediately, before the confirmation dialog finishes closing.
        state.threads = [parentThread, { ...idleChild, archivedAt: NOW_ISO }, workingChild];
        opts?.onArchived?.();
        await unmountArchivedRow();
        return AsyncResult.success(undefined);
      },
    });

  const renderTree = () => (
    <>
      <ConfirmDialogHost />
      <SpawnedChildren
        thread={parentThread}
        renamingThreadKey={null}
        onContextMenu={vi.fn()}
        onCommitRename={vi.fn()}
        onCancelRename={vi.fn()}
        onArchive={handleArchive}
      />
    </>
  );

  await using screen = await render(renderTree());
  unmountArchivedRow = () => screen.rerender(renderTree());

  await expandGroup(screen, "spawned-group-agents");
  const archiveButton = screen.container.querySelector<HTMLButtonElement>(
    'button[aria-label="Archive thread"]',
  )!;
  const workingRowButton = screen.container.querySelector<HTMLButtonElement>(
    '[data-testid="spawned-group-agents"] li:first-child button',
  )!;

  archiveButton.focus();
  await userEvent.keyboard("{Enter}");

  // Cancelling the real confirmation dialog returns focus to the still-focusable Archive button.
  await expect.element(page.getByRole("button", { name: "Cancel", exact: true })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  await expect.element(archiveButton).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  const confirmButton = page.getByRole("button", { name: "Confirm", exact: true });
  await expect.element(confirmButton).toBeVisible();
  await userEvent.click(confirmButton);

  // Wait for the dialog to fully close (status -> idle) and verify focus stays on the sibling row.
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.container.querySelector('button[aria-label="Archive thread"]')).toBeNull();
  await expect.element(workingRowButton).toHaveFocus();
});

it("does not steal focus from an unrelated closing confirmation dialog when a slow archive finishes", async () => {
  setup();
  resetConfirmDialogForTests();

  const idleChild = makeShell("child:idle", "Idle peer");
  const workingChild = makeShell("child:working", "Working peer", {
    updatedAt: NOW_ISO,
    runtime: {
      status: "running",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      providerName: "Claude",
      lastError: null,
      updatedAt: NOW_ISO,
    },
  });
  state.children = [
    { threadId: idleChild.id, participantId: "agent:idle", seat: null },
    { threadId: workingChild.id, participantId: "agent:working", seat: null },
  ];
  state.threads = [parentThread, idleChild, workingChild];

  let resolveSlowArchive!: () => void;
  const handleArchive = (
    threadRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
    title: string,
  ) =>
    archiveThreadWithPreflight({
      threadRef,
      threadTitle: title,
      confirmThreadArchive: false,
      archiveThread: async (_target, opts) => {
        await new Promise<void>((resolve) => {
          resolveSlowArchive = resolve;
        });
        opts?.onArchived?.();
        return AsyncResult.success(undefined);
      },
    });

  await using screen = await render(
    <>
      <ConfirmDialogHost />
      <button
        type="button"
        data-testid="other-dialog-trigger"
        onClick={() => {
          void requestConfirmDialog("Delete something else?", { variant: "destructive" });
        }}
      >
        Other action
      </button>
      <SpawnedChildren
        thread={parentThread}
        renamingThreadKey={null}
        onContextMenu={vi.fn()}
        onCommitRename={vi.fn()}
        onCancelRename={vi.fn()}
        onArchive={handleArchive}
      />
    </>,
  );

  await expandGroup(screen, "spawned-group-agents");
  const archiveButton = screen.container.querySelector<HTMLButtonElement>(
    'button[aria-label="Archive thread"]',
  )!;
  const otherTrigger = screen.container.querySelector<HTMLButtonElement>(
    '[data-testid="other-dialog-trigger"]',
  )!;

  archiveButton.focus();
  await userEvent.keyboard("{Enter}");

  // User activates another dialog while the slow archive is still in flight, then cancels it so
  // that second dialog enters its closing phase as the slow archive resolves.
  otherTrigger.focus();
  await userEvent.keyboard("{Enter}");
  const cancelButton = page.getByRole("button", { name: "Cancel", exact: true });
  await expect.element(cancelButton).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await act(async () => {
    resolveSlowArchive();
  });

  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  await expect.element(otherTrigger).toHaveFocus();
});

it("flips a pending-input peer agent into quick-archive live once 24 hours elapse", async () => {
  setup();
  using _clock = fakeTimers({ now: new Date(NOW_ISO) });

  const questionChild = makeShell("child:question", "Needs answer", {
    hasPendingUserInput: true,
    pendingUserInputAt: "2026-10-02T13:00:00.000Z",
    updatedAt: "2026-10-02T13:00:00.000Z",
    runtime: {
      status: "completed",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      providerName: "Claude",
      lastError: null,
      updatedAt: "2026-10-02T13:00:00.000Z",
    },
  });
  state.children = [{ threadId: questionChild.id, participantId: "agent:q", seat: null }];
  state.threads = [parentThread, questionChild];

  await using screen = await render(
    <SpawnedChildren
      thread={parentThread}
      renamingThreadKey={null}
      onContextMenu={vi.fn()}
      onCommitRename={vi.fn()}
      onCancelRename={vi.fn()}
      onArchive={state.onArchive}
    />,
  );

  await expandGroup(screen, "spawned-group-agents");
  expect(screen.container.querySelector('button[aria-label="Archive thread"]')).toBeNull();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
  });
  expect(screen.container.querySelector('button[aria-label="Archive thread"]')).not.toBeNull();
});

it("hides quick-archive for non-Owners and for read-only Owners", async () => {
  const idleChild = makeShell("child:idle", "Idle peer");

  setup();
  state.children = [{ threadId: idleChild.id, participantId: "agent:idle", seat: null }];
  state.threads = [parentThread, idleChild];
  state.access = {
    kind: "person",
    personId: "person:1",
    name: "Guest",
    owner: false,
    firstOwner: false,
    wide: false,
    retiredLinks: 0,
    levels: [],
  };

  await using nonOwnerScreen = await render(
    <SpawnedChildren
      thread={parentThread}
      renamingThreadKey={null}
      onContextMenu={vi.fn()}
      onCommitRename={vi.fn()}
      onCancelRename={vi.fn()}
      onArchive={state.onArchive}
    />,
  );
  await expandGroup(nonOwnerScreen, "spawned-group-agents");
  expect(nonOwnerScreen.container.querySelector('button[aria-label="Archive thread"]')).toBeNull();

  setup();
  state.children = [{ threadId: idleChild.id, participantId: "agent:idle", seat: null }];
  state.threads = [parentThread, idleChild];
  state.canOperate = false;
  state.access = {
    kind: "person",
    personId: "person:owner",
    name: "Owner",
    owner: true,
    firstOwner: true,
    wide: true,
    retiredLinks: 0,
    levels: [],
  };

  await using readOnlyScreen = await render(
    <SpawnedChildren
      thread={parentThread}
      renamingThreadKey={null}
      onContextMenu={vi.fn()}
      onCommitRename={vi.fn()}
      onCancelRename={vi.fn()}
      onArchive={state.onArchive}
    />,
  );
  await expandGroup(readOnlyScreen, "spawned-group-agents");
  expect(readOnlyScreen.container.querySelector('button[aria-label="Archive thread"]')).toBeNull();
});
