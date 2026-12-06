import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { readMcpAppDisplay, type McpAppDisplay } from "./mcpAppDisplay.logic";

const KEY = "j5:mcp-app-display";

// Required on use: Node can't load expo-sqlite, and unit tests import the feed that reads this.
const kvStore = () =>
  (require("expo-sqlite/kv-store") as typeof import("expo-sqlite/kv-store")).default;

function readStoredDisplay(): McpAppDisplay {
  try {
    return readMcpAppDisplay(kvStore().getItemSync(KEY));
  } catch {
    return "inline";
  }
}

const mcpAppDisplayAtom = Atom.make<McpAppDisplay>(readStoredDisplay()).pipe(Atom.keepAlive);

export function setMcpAppDisplay(display: McpAppDisplay) {
  kvStore().setItemSync(KEY, display);
  appAtomRegistry.set(mcpAppDisplayAtom, display);
}

export function useMcpAppDisplay(): McpAppDisplay {
  return useAtomValue(mcpAppDisplayAtom);
}
