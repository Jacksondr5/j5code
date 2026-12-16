import { useAtomValue } from "@effect/atom-react";
import { isOwnerAccess } from "@t3tools/client-runtime/j5/sharing";
import type { EnvironmentId } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useMemo } from "react";

import { j5Sharing } from "./guestAccess";
import { ownersThreadMenuActions } from "./threadMenuAccess.logic";

/**
 * A thread row's menu as the person may use it: Archive and Delete only for an Owner of the
 * thread's server (AC14). A server that has not answered withholds nothing, and refuses what is
 * not theirs.
 */
export function useOwnersThreadMenuActions(
  environmentId: EnvironmentId,
  actions: ReadonlyArray<MenuAction>,
): MenuAction[] {
  const owner = useAtomValue(j5Sharing.connectionAccess(environmentId), isOwnerAccess);
  return useMemo(() => ownersThreadMenuActions(actions, owner), [actions, owner]);
}
