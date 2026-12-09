import { useAtomValue } from "@effect/atom-react";
import { readMcpAppDisplay, type McpAppDisplay } from "@t3tools/client-runtime/j5/mcp-app-display";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";

const KEY = "j5:mcp-app-display";

// Required when first read, not on import: Node can't load expo-sqlite, and unit tests import the feed.
const kvStore = () =>
  (require("expo-sqlite/kv-store") as typeof import("expo-sqlite/kv-store")).default;

function readStoredDisplay(): McpAppDisplay {
  try {
    return readMcpAppDisplay(kvStore().getItemSync(KEY));
  } catch {
    return "inline";
  }
}

// Read on first use, so a launch in the background before the device unlocks doesn't settle on Inline.
const mcpAppDisplayAtom = Atom.writable(
  () => readStoredDisplay(),
  (context, display: McpAppDisplay) => context.setSelf(display),
).pipe(Atom.keepAlive);

export function setMcpAppDisplay(display: McpAppDisplay) {
  kvStore().setItemSync(KEY, display);
  appAtomRegistry.set(mcpAppDisplayAtom, display);
}

export function useMcpAppDisplay(): McpAppDisplay {
  return useAtomValue(mcpAppDisplayAtom);
}
