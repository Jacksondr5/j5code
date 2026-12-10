/**
 * Upstream's MCP "Use in another app" wizard needs T3 Connect, which J5 does not ship, so J5 hides
 * it the way it hides guest links (`GUEST_LINKS_OFFERED`). Upstream's other Connect doors are
 * already closed by its own cloud-config gates (`hasCloudPublicConfig()`).
 */
export const T3_CONNECT_OFFERED: boolean = false;

const CONNECT_PALETTE_ACTIONS: ReadonlySet<string> = new Set(["action:use-in-another-app"]);

/** Removes, in place, upstream's command palette actions that need T3 Connect. */
export function dropUnofferedConnectActions(items: Array<{ readonly value: string }>): void {
  if (T3_CONNECT_OFFERED) return;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (CONNECT_PALETTE_ACTIONS.has(items[index]!.value)) items.splice(index, 1);
  }
}
