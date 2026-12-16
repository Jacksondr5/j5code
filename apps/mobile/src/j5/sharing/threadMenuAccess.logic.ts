import type { MenuAction } from "@react-native-menu/menu";

/** A thread row's items only an Owner of its server may use, for now (People and access AC14). */
const OWNERS_ONLY: ReadonlySet<string> = new Set(["archive", "delete"]);

/**
 * A thread row's menu without Owners' items for someone who does not own the thread's server, at
 * any depth, since iOS nests them under More.
 */
export function ownersThreadMenuActions(
  actions: ReadonlyArray<MenuAction>,
  owner: boolean,
): MenuAction[] {
  if (owner) return [...actions];
  return actions.flatMap((action) =>
    action.id !== undefined && OWNERS_ONLY.has(action.id)
      ? []
      : [
          action.subactions === undefined
            ? action
            : { ...action, subactions: ownersThreadMenuActions(action.subactions, owner) },
        ],
  );
}
