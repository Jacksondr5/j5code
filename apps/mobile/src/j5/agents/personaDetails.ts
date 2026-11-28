import {
  AGENT_PERSONA_OVERRIDE_NOTE,
  agentPersonaEntryLabel,
  type AgentPersonaCatalogRow,
} from "@t3tools/client-runtime/j5/agent-personas";
import type { ServerProvider, AgentPersonaModelEntry } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export interface PersonaDetailRow {
  readonly label: string;
  readonly value: string;
  readonly tone?: "danger";
}

/**
 * What a persona's sheet shows about it. Models come from the
 * definition, read on open: `null` while it loads, and the catalog's resolved route if it fails.
 */
export function personaDetailRows(
  persona: Pick<
    AgentPersonaCatalogRow,
    | "origin"
    | "originLabel"
    | "authority"
    | "description"
    | "availabilityLabel"
    | "blockedReasons"
    | "route"
    | "overridesFolder"
  >,
  models:
    | { readonly status: "loading" }
    | { readonly status: "failed" }
    | {
        readonly status: "loaded";
        readonly route: ReadonlyArray<AgentPersonaModelEntry>;
        readonly models?: ReadonlyArray<AgentPersonaModelEntry>;
      },
  usageLine: string | null,
  providers: ReadonlyArray<ServerProvider> = [],
  /** The server's name; null for one without a name, undefined to leave it out. */
  environmentLabel?: string | null,
  resolve: MessageResolver = m,
): ReadonlyArray<PersonaDetailRow> {
  const origin = persona.origin?.kind === "folder" ? persona.origin.path : persona.originLabel;
  const source =
    origin === null || environmentLabel === undefined
      ? origin
      : environmentLabel === null
        ? resolve(
            msg("{origin} on this environment", {
              origin,
              $context: "where a persona comes from: a folder path or source",
            }),
          )
        : resolve(
            msg("{origin} on {environment}", {
              origin,
              environment: environmentLabel,
              $context:
                "where a persona comes from: a folder path or source, then the server's name",
            }),
          );
  return [
    {
      label: resolve(
        msg("Status", { $context: "noun, row label for whether a persona can launch" }),
      ),
      value: persona.availabilityLabel,
    },
    ...persona.blockedReasons.map((reason) => ({
      label: resolve(msg("Reason", { $context: "noun, row label for why a persona is blocked" })),
      value: reason,
      tone: "danger" as const,
    })),
    ...(source === null
      ? []
      : [
          {
            label: resolve(
              msg("Source", { $context: "noun, row label for where a persona comes from" }),
            ),
            value: source,
          },
        ]),
    ...(persona.overridesFolder
      ? [
          {
            label: resolve(
              msg("Override", {
                $context: "noun, row label noting this persona overrides another",
              }),
            ),
            value: resolve(AGENT_PERSONA_OVERRIDE_NOTE),
          },
        ]
      : []),
    {
      label: resolve(msg("Access", { $context: "noun, row label for a persona's access level" })),
      value: persona.authority,
    },
    ...(models.status === "loaded"
      ? (models.models ?? models.route).map((entry, index) => {
          const label = agentPersonaEntryLabel(entry, providers, resolve);
          return {
            label: resolve(msg("Model {number}", { number: index + 1 })),
            value: [label.provider, entry.model, label.reasoning]
              .filter((part) => part !== undefined)
              .join(" · "),
          };
        })
      : [
          {
            label: resolve(msg("Model", { $context: "noun, row label for a persona's model" })),
            value: models.status === "loading" ? resolve(msg("Loading…")) : persona.route,
          },
        ]),
    { label: resolve(msg("Description")), value: persona.description },
    ...(usageLine === null
      ? []
      : [
          {
            label: resolve(
              msg("Usage", { $context: "noun, row label for how often a persona is used" }),
            ),
            value: usageLine,
          },
        ]),
  ];
}
