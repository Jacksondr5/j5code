import type { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { useConnectionAccess } from "./access";
import { viewOnlyComposerProps } from "./viewOnlyComposer.logic";

/** What the composer says to someone whose level over the thread is Viewer; see `viewOnlyComposerProps`. */
export function useViewOnlyComposerProps(
  environmentId: EnvironmentId | null,
  canOperateThread: boolean,
): { readonly placeholder?: string } {
  const messages = useMessages();
  const access = useConnectionAccess(environmentId);
  const props = viewOnlyComposerProps({
    personNotOwner: access?.kind === "person" && !access.owner,
    canOperateThread,
  });
  return props.placeholder === undefined ? props : { placeholder: messages(props.placeholder) };
}
