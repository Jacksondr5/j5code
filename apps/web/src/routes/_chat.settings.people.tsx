import { createFileRoute } from "@tanstack/react-router";

import { PeoplePage } from "../j5/sharing/PeoplePage";

export const Route = createFileRoute("/_chat/settings/people")({
  component: PeoplePage,
  // The server to open on, as the Share dialog sends an Owner to join a J5 Connect there.
  validateSearch: (raw: Record<string, unknown>): { readonly server?: string } =>
    typeof raw.server === "string" ? { server: raw.server } : {},
});
