import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  hostRightPanel,
  migratePersistedRightPanelState,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../../rightPanelStore";
import {
  legacyArtifactSelections,
  openArtifactSurface,
  useArtifactPanelSelectionStore,
} from "./artifactPanelSelection";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const refB = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-B"));

// What J5 stored at its own right-panel version 16, before the selection moved out.
const j5V16State = {
  byThreadKey: {
    "env-1:thread-A": {
      isOpen: true,
      activeSurfaceId: "artifacts",
      surfaces: [
        { id: "diff", kind: "diff" },
        { id: "artifacts", kind: "artifacts", selectedPath: "plan.md", selectionRequestId: 3 },
        { id: "side-chat:thread-B", kind: "side-chat", threadId: "thread-B" },
      ],
    },
  },
  threadPanelVisibilityByThreadKey: {},
};

beforeEach(() => {
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
  useArtifactPanelSelectionStore.setState({ byThreadKey: {} });
});

describe("artifact panel selection", () => {
  it("migrates a J5 v16 right panel though upstream's version is 16 too, with every surface kept", async () => {
    const { storage, name, version } = useRightPanelStore.persist.getOptions();
    expect(version).toBe(16);
    await storage!.setItem(name!, { state: j5V16State, version: 16 });
    await useRightPanelStore.persist.rehydrate();

    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "artifacts",
      surfaces: [
        { id: "diff", kind: "diff" },
        { id: "artifacts", kind: "artifacts", selectedPath: "plan.md", selectionRequestId: 3 },
        { id: "thread:thread-B", kind: "thread", threadId: "thread-B" },
      ],
    });
  });

  it("keeps J5 artifact surfaces while dropping the removed agents surface", () => {
    expect(
      migratePersistedRightPanelState({
        byThreadKey: {
          "env-1:thread-A": {
            isOpen: true,
            activeSurfaceId: "agents",
            surfaces: [
              { id: "agents", kind: "agents" },
              { id: "artifacts", kind: "artifacts" },
            ],
          },
        },
      }).byThreadKey,
    ).toEqual({
      "env-1:thread-A": {
        isOpen: true,
        activeSurfaceId: "artifacts",
        surfaces: [{ id: "artifacts", kind: "artifacts" }],
      },
    });
  });

  it("carries the selection a J5 v16 right panel stored", () => {
    expect(legacyArtifactSelections(JSON.stringify({ state: j5V16State, version: 16 }))).toEqual({
      "env-1:thread-A": { path: "plan.md", requestId: 3 },
    });
    expect(legacyArtifactSelections(null)).toEqual({});
    expect(legacyArtifactSelections("not json")).toEqual({});
  });

  it("opens a referenced artifact in the singleton surface", () => {
    openArtifactSurface(refA, "plan.md");
    openArtifactSurface(refA, "diagrams/system.html");

    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "artifacts",
      surfaces: [{ id: "artifacts", kind: "artifacts" }],
    });
    expect(useArtifactPanelSelectionStore.getState().byThreadKey["env-1:thread-A"]).toEqual({
      path: "diagrams/system.html",
      requestId: 2,
    });
  });

  it("selects the artifact in the host's panel for a side chat's link", () => {
    const unhost = hostRightPanel(refB, refA);
    try {
      openArtifactSurface(refB, "plan.md");
    } finally {
      unhost();
    }

    expect(useArtifactPanelSelectionStore.getState().byThreadKey).toEqual({
      "env-1:thread-A": { path: "plan.md", requestId: 1 },
    });
  });

  it("forgets the selection when the Artifacts surface closes", () => {
    openArtifactSurface(refA, "plan.md");
    useRightPanelStore.getState().closeSurface(refA, "artifacts");

    expect(useArtifactPanelSelectionStore.getState().byThreadKey).toEqual({});
  });
});
