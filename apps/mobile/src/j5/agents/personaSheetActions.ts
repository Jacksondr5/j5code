import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export type PersonaSheetAction = "edit" | "duplicate" | "export" | "copy" | "remove" | "restore";

/** What a persona's sheet offers, in order. A removed persona offers only Restore. */
export function personaSheetActions(
  persona: { readonly removed: boolean; readonly editable: boolean },
  hasOtherEnvironments: boolean,
): ReadonlyArray<PersonaSheetAction> {
  if (persona.removed) return ["restore"];
  return [
    ...(persona.editable ? (["edit"] as const) : []),
    "duplicate",
    "export",
    ...(hasOtherEnvironments ? (["copy"] as const) : []),
    "remove",
  ];
}

/** The one word a Personas row shows under the name; the sheet holds the detail behind it. */
export function personaRowMarker(
  persona: {
    readonly removed: boolean;
    readonly blocked: boolean;
    readonly overrideLabel: string | null;
  },
  resolve: MessageResolver = m,
): { readonly label: string; readonly tone: "muted" | "danger" } | null {
  if (persona.removed)
    return {
      label: resolve(msg("Removed", { $context: "persona state, removed from the library" })),
      tone: "muted",
    };
  if (persona.blocked)
    return {
      label: resolve(msg("Blocked", { $context: "persona state, cannot launch" })),
      tone: "danger",
    };
  if (persona.overrideLabel !== null) return { label: persona.overrideLabel, tone: "muted" };
  return null;
}
