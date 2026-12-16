import type { ContextMenuItem, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));

import { closeSharingDialog, sharingDialogStore } from "./sharingDialogs";
import {
  narrowThreadMenuItems,
  provideSharingMenuAccess,
  provideSharingServerOwner,
  runSharingMenuAction,
  sharingMenuItems,
  showWithBulkSharingMenuItems,
} from "./sharingMenu";

type UpstreamId = "rename" | "mark-unread" | "copy" | "project-settings" | "archive" | "delete";

const upstream: ReadonlyArray<ContextMenuItem<UpstreamId>> = [
  { id: "rename", label: "Rename thread" },
  { id: "mark-unread", label: "Mark unread" },
  { id: "copy", label: "Copy" },
  { id: "project-settings", label: "Project settings" },
  { id: "archive", label: "Archive thread" },
  { id: "delete", label: "Delete" },
];

const labels = (items: ReadonlyArray<ContextMenuItem>) => items.map((item) => item.label);

afterEach(() => closeSharingDialog());

describe("the thread menu for an Owner", () => {
  it("adds Share after Copy and keeps everything upstream listed", () => {
    expect(labels(sharingMenuItems(upstream, null, { canShare: true }))).toEqual([
      "Rename thread",
      "Mark unread",
      "Copy",
      "Share thread…",
      "Project settings",
      "Archive thread",
      "Delete",
    ]);
  });

  it("offers Leave on a thread the Owner holds a level on, whatever their device manages", () => {
    expect(
      labels(
        sharingMenuItems(
          upstream,
          { owner: true, level: "owner", holdsThread: true, startsInProject: true },
          { canShare: false },
        ),
      ),
    ).toEqual([
      "Rename thread",
      "Mark unread",
      "Copy",
      "Share thread…",
      "Project settings",
      "Leave thread",
      "Archive thread",
      "Delete",
    ]);
  });

  it("greys Share on a device without Manage access, with no notice", () => {
    const share = sharingMenuItems(upstream, null, { canShare: false }).find(
      (item) => item.label === "Share thread…",
    );
    expect(share?.disabled).toBe(true);
  });
});

describe("the thread menu for someone who is not an Owner", () => {
  it("leaves out archiving, deleting and project settings for a Collaborator", () => {
    const items = sharingMenuItems(
      upstream,
      { owner: false, level: "collaborator", holdsThread: false, startsInProject: true },
      { canShare: false },
    );
    expect(labels(items)).toEqual(["Rename thread", "Mark unread", "Copy", "Share thread…"]);
    expect(items.find((item) => item.label === "Share thread…")?.disabled).toBe(true);
  });

  it("offers Leave where Archive stood to someone holding a level on the thread", () => {
    expect(
      labels(
        sharingMenuItems(
          upstream,
          { owner: false, level: "collaborator", holdsThread: true, startsInProject: true },
          { canShare: false },
        ),
      ),
    ).toEqual(["Rename thread", "Mark unread", "Copy", "Share thread…", "Leave thread"]);
  });

  it("gives Cmd+K the same list with none of J5's items added", () => {
    const thread = { environmentId: "env-1", threadId: "thread-1" } as ScopedThreadRef;
    provideSharingMenuAccess(() => ({
      owner: false,
      level: "collaborator",
      holdsThread: true,
      startsInProject: true,
    }));
    try {
      expect(labels(narrowThreadMenuItems(upstream, thread))).toEqual([
        "Rename thread",
        "Mark unread",
        "Copy",
      ]);
    } finally {
      provideSharingMenuAccess(() => null);
    }
  });

  it("gives a Viewer no Mark unread, since the read marker is everyone's", () => {
    expect(
      labels(
        sharingMenuItems(
          upstream,
          { owner: false, level: "viewer", holdsThread: true, startsInProject: false },
          { canShare: false },
        ),
      ),
    ).toEqual(["Rename thread", "Copy", "Share thread…", "Leave thread"]);
  });

  it("offers no Leave to someone who reaches the thread only through a wider scope", () => {
    expect(
      labels(
        sharingMenuItems(
          upstream,
          { owner: false, level: "viewer", holdsThread: false, startsInProject: false },
          { canShare: false },
        ),
      ),
    ).not.toContain("Leave thread");
  });
});

describe("a new thread from the thread menu", () => {
  const withBranch: ReadonlyArray<ContextMenuItem<UpstreamId | "new-thread-on-branch">> = [
    { id: "new-thread-on-branch", label: "New thread on main" },
    ...upstream,
  ];
  const newThread = (startsInProject: boolean) =>
    sharingMenuItems(
      withBranch,
      { owner: false, level: "collaborator", holdsThread: true, startsInProject },
      { canShare: false },
    ).find((item) => item.id === "new-thread-on-branch");

  it("is disabled for a thread's Collaborator, who cannot start one in its project", () => {
    expect(newThread(false)?.disabled).toBe(true);
  });

  it("is left as upstream built it for someone who can", () => {
    expect(newThread(true)?.disabled).toBeUndefined();
  });
});

describe("the menu for several selected threads", () => {
  const bulk: ReadonlyArray<ContextMenuItem<"settle" | "mark-unread" | "delete">> = [
    { id: "settle", label: "Settle (2)" },
    { id: "mark-unread", label: "Mark unread (2)" },
    { id: "delete", label: "Delete (2)" },
  ];
  it("offers Delete only when the person owns every selected thread's server", async () => {
    const owned = "env-owned" as EnvironmentId;
    const shared = "env-shared" as EnvironmentId;
    provideSharingServerOwner((environmentId) => environmentId === owned);
    try {
      const shown = async (environmentIds: ReadonlyArray<EnvironmentId>) => {
        const show = vi.fn(async (_items: ReadonlyArray<ContextMenuItem>) => null);
        await showWithBulkSharingMenuItems(show, environmentIds)(bulk);
        return labels(show.mock.calls[0]![0]);
      };
      expect(await shown([owned, owned])).toEqual(["Settle (2)", "Mark unread (2)", "Delete (2)"]);
      expect(await shown([owned, shared])).toEqual(["Settle (2)", "Mark unread (2)"]);
    } finally {
      provideSharingServerOwner(() => true);
    }
  });
});

describe("running an item J5 added", () => {
  const thread = { environmentId: "env-1", threadId: "thread-1" } as ScopedThreadRef;

  it("opens the Share dialog on the thread", () => {
    expect(runSharingMenuAction("j5:share-thread", thread)).toBe(true);
    expect(sharingDialogStore.read().request).toEqual({
      kind: "share",
      environmentId: "env-1",
      scope: { kind: "thread", threadId: "thread-1" },
    });
  });

  it("opens the Leave confirmation on the thread", () => {
    expect(runSharingMenuAction("j5:leave-thread", thread)).toBe(true);
    expect(sharingDialogStore.read().request).toEqual({
      kind: "leave",
      environmentId: "env-1",
      scope: { kind: "thread", threadId: "thread-1" },
    });
  });

  it("leaves upstream's own items to upstream", () => {
    expect(runSharingMenuAction("rename", thread)).toBe(false);
  });
});
