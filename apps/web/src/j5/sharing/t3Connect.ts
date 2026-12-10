/**
 * Upstream's MCP "Use in another app" wizard needs T3 Connect, which J5 does not ship, so J5 hides
 * it the way it hides guest links (`GUEST_LINKS_OFFERED`). Upstream's other Connect doors are
 * already closed by its own cloud-config gates (`hasCloudPublicConfig()`).
 */
export const T3_CONNECT_OFFERED: boolean = false;
