import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import "../../index.css";

import { filesystemEnvironment } from "../../state/filesystem";
import { useRightPanelStore } from "../../rightPanelStore";
import { useArtifactPanelSelectionStore } from "./artifactPanelSelection";

const { workspaceSearch, filesystemMetadata, chooseMenuItem } = vi.hoisted(() => ({
  workspaceSearch: vi.fn(),
  filesystemMetadata: vi.fn(),
  chooseMenuItem: vi.fn(),
}));
vi.mock(import("../../state/use-atom-query-runner"), async (original) => ({
  ...(await original()),
  useAtomQueryRunner: ((family: unknown) =>
    family === filesystemEnvironment.getMetadata ? filesystemMetadata : workspaceSearch) as never,
}));
// Atoms derived from the server config run in the real registry over a missing config.
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const noConfig = Atom.make(null);
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => noConfig) as never },
  };
});
// A standard client session, so environment-owned file links can open.
vi.mock(import("../../state/session"), async (original) => {
  const { AuthStandardClientScopes } = await import("@t3tools/contracts");
  const granted = new Set<string>(AuthStandardClientScopes);
  const hasScope = (environmentId: unknown, scope: string) =>
    environmentId !== null && granted.has(scope);
  return {
    ...(await original()),
    useEnvironmentScope: hasScope as never,
    readEnvironmentScope: hasScope as never,
  };
});
vi.mock(import("../../remoteOpen"), async (original) => ({
  ...(await original()),
  useRemoteOpenResolution: () => ({ state: { mode: "local-exec" }, isResolved: true }) as never,
}));

vi.mock(import("../../localApi"), async (original) => ({
  ...(await original()),
  readLocalApi: () => ({ contextMenu: { show: chooseMenuItem } }) as never,
}));

import ChatMarkdown from "../../components/ChatMarkdown";

// FORK.md case 33: a chat link to `artifacts/…` is an artifact, not a workspace file.
describe("ChatMarkdown artifact references", () => {
  const threadRef = {
    environmentId: EnvironmentId.make("env-artifact"),
    threadId: ThreadId.make("thread-artifact"),
  };

  it("styles artifact references and opens them in the artifact surface", async () => {
    workspaceSearch.mockReset().mockResolvedValue(AsyncResult.success({ entries: [] }));
    filesystemMetadata.mockReset().mockResolvedValue(AsyncResult.success({ entries: [null] }));
    using openPanel = vi.spyOn(useRightPanelStore.getState(), "open").mockImplementation(() => {});
    using openFile = vi
      .spyOn(useRightPanelStore.getState(), "openFile")
      .mockImplementation(() => {});
    await using screen = await render(
      <ChatMarkdown cwd="/tmp/project" text="[Plan](artifacts/plan.md)" threadRef={threadRef} />,
    );
    const link = screen.container.querySelector<HTMLAnchorElement>("a[data-artifact]");
    expect(link).not.toBeNull();
    expect(link!.className).toContain("border-info/35");
    expect(link!.textContent).toContain("Artifact");

    await act(async () => link!.click());

    expect(openPanel).toHaveBeenCalledExactlyOnceWith(threadRef, "artifacts");
    expect(
      useArtifactPanelSelectionStore.getState().byThreadKey[scopedThreadKey(threadRef)]?.path,
    ).toBe("plan.md");
    expect(openFile).not.toHaveBeenCalled();
  });

  it("opens an artifact reference through onOpenArtifact where no thread panel is on screen", async () => {
    workspaceSearch.mockReset().mockResolvedValue(AsyncResult.success({ entries: [] }));
    filesystemMetadata.mockReset().mockResolvedValue(AsyncResult.success({ entries: [null] }));
    using openPanel = vi.spyOn(useRightPanelStore.getState(), "open").mockImplementation(() => {});
    const onOpenArtifact = vi.fn<(path: string) => void>();
    for (const ref of [threadRef, undefined]) {
      onOpenArtifact.mockReset();
      await using screen = await render(
        <ChatMarkdown
          cwd="/tmp/project"
          environmentId={threadRef.environmentId}
          text="[Plan](artifacts/plan.md)"
          threadRef={ref}
          onOpenArtifact={onOpenArtifact}
        />,
      );
      const link = screen.container.querySelector<HTMLAnchorElement>("a[data-artifact]");
      expect(link).not.toBeNull();

      await act(async () => link!.click());

      expect(onOpenArtifact).toHaveBeenCalledExactlyOnceWith("plan.md");
    }
    expect(openPanel).not.toHaveBeenCalled();

    // With neither, nothing can open it, so the chip stays a copy-only menu button.
    await using screen = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        environmentId={threadRef.environmentId}
        text="[Plan](artifacts/plan.md)"
      />,
    );
    expect(screen.container.querySelector("a[data-artifact]")).toBeNull();
    expect(screen.container.querySelector("button[data-artifact]")).not.toBeNull();
  });

  it("copies an artifact reference as its logical path, not a workspace path", async () => {
    workspaceSearch.mockReset().mockResolvedValue(AsyncResult.success({ entries: [] }));
    filesystemMetadata.mockReset().mockResolvedValue(AsyncResult.success({ entries: [null] }));
    chooseMenuItem.mockReset().mockResolvedValue("copy-full");
    const copied = vi.fn<(text: string) => void>();
    using _writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async (text) => copied(text));
    using _write = vi.spyOn(navigator.clipboard, "write").mockImplementation(async (items) => {
      copied(await (await items[0]!.getType("text/plain")).text());
    });
    await using screen = await render(
      <ChatMarkdown cwd="/tmp/project" text="[Plan](artifacts/plan.md)" threadRef={threadRef} />,
    );
    const link = screen.container.querySelector<HTMLAnchorElement>("a[data-artifact]")!;

    await act(async () => {
      link.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 10,
          clientY: 10,
        }),
      );
    });

    const offered = chooseMenuItem.mock.lastCall![0].map((item: { id: string }) => item.id);
    expect(offered).toEqual(["copy-full"]);
    await vi.waitFor(() => expect(copied).toHaveBeenCalledWith("artifacts/plan.md"));
  });
});
