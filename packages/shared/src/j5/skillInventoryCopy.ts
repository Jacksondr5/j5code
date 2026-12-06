import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

import type { SkillOrigin } from "./skillInventory.ts";

/** `skillLinkUnavailableReason` in the UI language; the server keeps the English one. */
export function skillLinkUnavailableReasonCopy(
  origin: SkillOrigin,
  resolve: MFunctionType = mFallback,
): string | undefined {
  switch (origin) {
    case "Plugin":
      return resolve(
        msg(
          "Install the whole plugin separately; its skills may depend on hooks, MCP servers, or provider behavior.",
        ),
      );
    case "Built-in":
      return resolve(msg("Built-in and administrator-managed skills cannot be linked."));
    case "Other":
      return resolve(
        msg(
          "The source is unclassified. Only standalone Personal, Project, and Catalog skills can be linked.",
        ),
      );
    default:
      return undefined;
  }
}
