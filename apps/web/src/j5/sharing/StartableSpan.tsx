import type { ComponentProps } from "react";

import { useCanStartInAny } from "./access";

/** Case 90: an upstream New thread door's `span`, rendered only where a checkout can take one. */
export function StartableSpan({
  projects,
  ...props
}: ComponentProps<"span"> & { readonly projects: Parameters<typeof useCanStartInAny>[0] }) {
  return useCanStartInAny(projects) ? <span {...props} /> : null;
}
