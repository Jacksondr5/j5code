import {
  isAgentPersonaAuthorityPolicy,
  type OrchestrationV2AgentPersonaAssignment,
  type OrchestrationV2AgentPersonaCommandAssignment,
  ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";

import { agentPersonaEntryMatches } from "./agentPersonaRouting.ts";
import type { AgentPersonaRouteResolution } from "./agentPersonaRouting.ts";
import { providerCanEnforceAgentPersonaAuthority } from "./agentPersonaProviderPolicy.ts";
import {
  getBuiltInAgentPersona,
  agentPersonaPolicy,
  mapAgentPersonaPolicy,
  type AgentAuthorityPolicyId,
  type AgentPersonaId,
  type AgentPersonaDefinition,
} from "./agentPersonas.ts";

type AvailableAgentPersonaRoute = Extract<AgentPersonaRouteResolution, { status: "available" }>;

export type AgentPersonaAssignmentResult =
  | {
      readonly status: "assigned";
      readonly assignment: OrchestrationV2AgentPersonaCommandAssignment;
    }
  | {
      readonly status: "invalid-authority-policy";
      readonly personaId: AgentPersonaId;
      readonly requestedPolicy: AgentAuthorityPolicyId;
      readonly allowedPolicies: ReadonlyArray<AgentAuthorityPolicyId>;
    }
  | {
      readonly status: "authority-not-enforceable";
      readonly personaId: AgentPersonaId;
      readonly requestedPolicy: AgentAuthorityPolicyId;
      readonly driver: AvailableAgentPersonaRoute["driver"];
    };

export function personaCompactionForInstance(
  definition: AgentPersonaDefinition,
  driver: string,
  instanceId: ProviderInstanceId,
) {
  const overrides = definition.providerOverrides;
  return driver === "claudeAgent" && overrides && Object.hasOwn(overrides, instanceId)
    ? { claudeCompaction: overrides[instanceId] }
    : {};
}

export function buildAgentPersonaAssignment(input: {
  readonly resolution: AvailableAgentPersonaRoute;
  readonly definition?: AgentPersonaDefinition;
  readonly authorityPolicy?: AgentAuthorityPolicyId;
}): AgentPersonaAssignmentResult {
  const definition = input.definition ?? getBuiltInAgentPersona(input.resolution.personaId);
  const authorityPolicy = input.authorityPolicy ?? agentPersonaPolicy(definition);
  if (mapAgentPersonaPolicy(authorityPolicy) !== agentPersonaPolicy(definition)) {
    return {
      status: "invalid-authority-policy",
      personaId: definition.id,
      requestedPolicy: authorityPolicy,
      allowedPolicies: [agentPersonaPolicy(definition)],
    };
  }
  if (!providerCanEnforceAgentPersonaAuthority(input.resolution.driver, authorityPolicy)) {
    return {
      status: "authority-not-enforceable",
      personaId: definition.id,
      requestedPolicy: authorityPolicy,
      driver: input.resolution.driver,
    };
  }

  return {
    status: "assigned",
    assignment: {
      personaId: definition.id,
      definitionVersion: definition.version,
      authorityPolicy: mapAgentPersonaPolicy(authorityPolicy),
      resolvedRoute: input.resolution.route,
      ...(input.resolution.entryIndex === undefined
        ? {}
        : { resolvedEntryIndex: input.resolution.entryIndex }),
      ...personaCompactionForInstance(
        definition,
        input.resolution.driver,
        input.resolution.modelSelection.instanceId,
      ),
      resolvedDriver: ProviderDriverKind.make(input.resolution.driver),
      resolvedModelSelection: input.resolution.modelSelection,
    },
  };
}

export function validateAgentPersonaAssignment(
  assignment: OrchestrationV2AgentPersonaAssignment,
  definition: AgentPersonaDefinition = getBuiltInAgentPersona(assignment.personaId),
): string | undefined {
  if (assignment.definitionVersion !== definition.version) {
    return "Persona assignment uses an unknown definition version.";
  }
  if (
    !isAgentPersonaAuthorityPolicy(assignment.authorityPolicy) ||
    mapAgentPersonaPolicy(assignment.authorityPolicy) !== agentPersonaPolicy(definition)
  ) {
    return "Persona assignment uses an authority policy outside its definition.";
  }
  if (
    assignment.runtimeModeOverride === undefined &&
    !providerCanEnforceAgentPersonaAuthority(assignment.resolvedDriver, assignment.authorityPolicy)
  ) {
    return "Persona assignment targets a provider that cannot enforce its authority policy.";
  }
  const { claudeCompaction } = personaCompactionForInstance(
    definition,
    assignment.resolvedDriver,
    assignment.resolvedModelSelection.instanceId,
  );
  if (
    assignment.claudeCompaction?.autoCompactWindow !== claudeCompaction?.autoCompactWindow ||
    assignment.claudeCompaction?.idleCompaction !== claudeCompaction?.idleCompaction
  ) {
    return "Persona compaction settings do not match the launch snapshot.";
  }
  if (assignment.resolvedRoute === "override") {
    return assignment.definitionDigest === undefined
      ? "Human runtime overrides require a saved persona snapshot."
      : undefined;
  }
  const target =
    definition.modelRoute[
      assignment.resolvedEntryIndex ?? (assignment.resolvedRoute === "primary" ? 0 : 1)
    ];
  if (
    target === undefined ||
    !agentPersonaEntryMatches(target, assignment.resolvedModelSelection, assignment.resolvedDriver)
  ) {
    return "Persona assignment does not match its declared model route.";
  }
  return undefined;
}
