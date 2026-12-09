import { useSyncExternalStore } from "react";

import { readMcpAppDisplay, type McpAppDisplay } from "@t3tools/client-runtime/j5/mcp-app-display";
import { visibleTimelineEntries } from "./mcpAppDisplay.logic";

const KEY = "j5:mcp-app-display";
const listeners = new Set<() => void>();

function getMcpAppDisplay(): McpAppDisplay {
  try {
    return readMcpAppDisplay(window.localStorage.getItem(KEY));
  } catch {
    return "inline";
  }
}

export function setMcpAppDisplay(display: McpAppDisplay) {
  window.localStorage.setItem(KEY, display);
  for (const listener of listeners) listener();
}

function subscribeMcpAppDisplay(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useMcpAppDisplay(): McpAppDisplay {
  return useSyncExternalStore(subscribeMcpAppDisplay, getMcpAppDisplay, () => "inline");
}

export function useJ5VisibleTimelineEntries<Entry extends { readonly kind: string }>(
  entries: Entry[],
): Entry[] {
  // The React Compiler memoizes this, so rows see the same array until entries or the setting change.
  return visibleTimelineEntries(entries, useMcpAppDisplay());
}
