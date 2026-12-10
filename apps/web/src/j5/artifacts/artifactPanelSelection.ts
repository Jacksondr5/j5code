import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../../lib/storage";
import { rightPanelHostRef, useRightPanelStore } from "../../rightPanelStore";

export interface ArtifactPanelSelection {
  readonly path: string | null;
  /** Bumped on every open, so opening the same artifact again remounts the panel on it. */
  readonly requestId: number;
}

const NO_SELECTION: ArtifactPanelSelection = { path: null, requestId: 0 };
const STORAGE_KEY = "j5code:artifact-panel-selection";
// Before J5 kept the selection here, it lived on the Artifacts surface in upstream's store.
const LEGACY_RIGHT_PANEL_STORAGE_KEY = "t3code:right-panel-state:v2";

function browserStorage(): Storage | undefined {
  return typeof window !== "undefined" ? window.localStorage : undefined;
}

export function legacyArtifactSelections(
  raw: string | null,
): Record<string, ArtifactPanelSelection> {
  if (raw === null) return {};
  try {
    const byThreadKey: unknown = JSON.parse(raw)?.state?.byThreadKey;
    if (!byThreadKey || typeof byThreadKey !== "object") return {};
    return Object.fromEntries(
      Object.entries(byThreadKey).flatMap(([threadKey, threadState]) => {
        const surfaces: unknown = threadState?.surfaces;
        const artifacts = Array.isArray(surfaces)
          ? surfaces.find((surface) => surface?.kind === "artifacts")
          : undefined;
        if (typeof artifacts?.selectedPath !== "string") return [];
        const requestId = artifacts.selectionRequestId;
        return [
          [
            threadKey,
            {
              path: artifacts.selectedPath,
              requestId: Number.isSafeInteger(requestId) && requestId >= 0 ? requestId : 0,
            },
          ],
        ];
      }),
    );
  } catch {
    return {};
  }
}

/** Seeds from upstream's store only while J5's own key is empty. */
function initialArtifactSelections(): Record<string, ArtifactPanelSelection> {
  try {
    const storage = browserStorage();
    if (!storage || storage.getItem(STORAGE_KEY) !== null) return {};
    return legacyArtifactSelections(storage.getItem(LEGACY_RIGHT_PANEL_STORAGE_KEY));
  } catch {
    return {};
  }
}

interface ArtifactPanelSelectionState {
  readonly byThreadKey: Record<string, ArtifactPanelSelection>;
}

export const useArtifactPanelSelectionStore = create<ArtifactPanelSelectionState>()(
  persist(() => ({ byThreadKey: initialArtifactSelections() }), {
    name: STORAGE_KEY,
    version: 1,
    storage: createJSONStorage(() => resolveStorage(browserStorage())),
  }),
);

export function useArtifactPanelSelection(ref: ScopedThreadRef): ArtifactPanelSelection {
  return useArtifactPanelSelectionStore(
    (state) => state.byThreadKey[scopedThreadKey(ref)] ?? NO_SELECTION,
  );
}

// A selection lives as long as its panel's Artifacts surface, so "+" reopens the list.
useRightPanelStore.subscribe(({ byThreadKey: panels }) => {
  const selections = useArtifactPanelSelectionStore.getState().byThreadKey;
  const kept = Object.entries(selections).filter(([threadKey]) =>
    panels[threadKey]?.surfaces.some((surface) => surface.kind === "artifacts"),
  );
  if (kept.length === Object.keys(selections).length) return;
  useArtifactPanelSelectionStore.setState({ byThreadKey: Object.fromEntries(kept) });
});

/** Opens the panel's Artifacts surface on one artifact, in the panel that hosts `ref`. */
export function openArtifactSurface(ref: ScopedThreadRef, path: string): void {
  const threadKey = scopedThreadKey(rightPanelHostRef(ref));
  useArtifactPanelSelectionStore.setState((state) => ({
    byThreadKey: {
      ...state.byThreadKey,
      [threadKey]: { path, requestId: (state.byThreadKey[threadKey]?.requestId ?? 0) + 1 },
    },
  }));
  useRightPanelStore.getState().open(ref, "artifacts");
}
