import { createFileRoute } from "@tanstack/react-router";

import { MemoryVaultSettingsPage } from "../j5/vaults/MemoryVaultSettingsPage";

export const Route = createFileRoute("/_chat/settings/memory-vaults")({
  component: MemoryVaultSettingsPage,
});
