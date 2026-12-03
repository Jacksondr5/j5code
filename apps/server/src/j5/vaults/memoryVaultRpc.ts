import { AuthOrchestrationReadScope, AuthSettingsWriteScope } from "@t3tools/contracts";
import {
  J5_MEMORY_VAULT_WS_METHODS,
  type MemoryVaultAttachRequest,
  type MemoryVaultCreateRequest,
  type MemoryVaultDetachRequest,
  type MemoryVaultPreviewReachRequest,
  type MemoryVaultReadThreadRequest,
  type MemoryVaultSetBindingRequest,
  type MemoryVaultSetSetupStateRequest,
  type MemoryVaultUpdateRequest,
  type MemoryVaultValidateRequest,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";

import { failAsJ5ActionError } from "../rpcActionError.ts";
import { isOwner } from "../sharing/connectionWriter.ts";
import { PersonAccess, type SessionIdentity } from "../sharing/PersonAccess.ts";
import { MemoryVaultService, MemoryVaultServiceError } from "./MemoryVaultService.ts";

const METHODS = J5_MEMORY_VAULT_WS_METHODS;

/**
 * Memory Vault management and grants are Owner-only (`settings:write` — held exclusively by
 * Owners, blocking even server-scope Collaborators). Thread reads and revision notifications use
 * `orchestration:read` and are gated to Collaborators+ in `AccessGate.ts` (Viewers see nothing,
 * Memory Vaults AC12–AC14).
 */
export const MEMORY_VAULT_RPC_SCOPES = {
  [METHODS.listVaults]: AuthSettingsWriteScope,
  [METHODS.readThreadVaults]: AuthOrchestrationReadScope,
  [METHODS.createVault]: AuthSettingsWriteScope,
  [METHODS.attachVault]: AuthSettingsWriteScope,
  [METHODS.detachVault]: AuthSettingsWriteScope,
  [METHODS.updateVault]: AuthSettingsWriteScope,
  [METHODS.setBinding]: AuthSettingsWriteScope,
  [METHODS.previewBindingReach]: AuthSettingsWriteScope,
  [METHODS.validateVault]: AuthSettingsWriteScope,
  [METHODS.setSetupState]: AuthSettingsWriteScope,
  [METHODS.subscribeChanges]: AuthOrchestrationReadScope,
} as const;

const mapVaultError = failAsJ5ActionError({
  refusals: ["MemoryVaultServiceError"],
  failed: "Memory Vault operation failed.",
});

export const makeMemoryVaultRpcHandlers = Effect.fn("makeMemoryVaultRpcHandlers")(function* (
  session: SessionIdentity,
) {
  const vaults = yield* MemoryVaultService;
  const people = yield* PersonAccess;

  const actorPersonId = Effect.gen(function* () {
    const reach = yield* people.sessionReach(session).pipe(
      Effect.mapError(
        (cause) =>
          new MemoryVaultServiceError({
            code: "storage",
            message: "Could not verify the signed-in person for this Memory Vault action.",
            cause,
          }),
      ),
    );
    if (reach.kind === "person") return reach.person.personId;
    if (reach.kind === "service") {
      return yield* people.firstOwner.pipe(
        Effect.map((owner) => owner.personId),
        Effect.mapError(
          (cause) =>
            new MemoryVaultServiceError({
              code: "storage",
              message: "No server Owner record is available for this Memory Vault action.",
              cause,
            }),
        ),
      );
    }
    return yield* new MemoryVaultServiceError({
      code: "invalid_request",
      message: "An authenticated Owner identity is required for this Memory Vault action.",
    });
  });

  const readThreadVaults = Effect.fn("j5.vaults.rpc.readThreadVaults")(function* (
    input: MemoryVaultReadThreadRequest,
  ) {
    const owner = yield* isOwner(session);
    const viewerPersonId = owner
      ? null
      : yield* people.sessionReach(session).pipe(
          Effect.map((reach) => (reach.kind === "person" ? reach.person.personId : null)),
          Effect.orElseSucceed(() => null),
        );
    return yield* vaults
      .readForThread({
        threadId: input.threadId,
        draftProjectId: input.projectId,
        includeOffAndOwnerFields: owner,
        viewerPersonId,
      })
      .pipe(Effect.catch(mapVaultError));
  });

  return {
    [METHODS.listVaults]: () => vaults.listAll().pipe(Effect.catch(mapVaultError)),
    [METHODS.readThreadVaults]: readThreadVaults,
    [METHODS.createVault]: (input: MemoryVaultCreateRequest) =>
      actorPersonId.pipe(
        Effect.flatMap((personId) => vaults.create(input, personId)),
        Effect.map((vault) => ({ vault })),
        Effect.catch(mapVaultError),
      ),
    [METHODS.attachVault]: (input: MemoryVaultAttachRequest) =>
      actorPersonId.pipe(
        Effect.flatMap((personId) => vaults.attach(input, personId)),
        Effect.map((vault) => ({ vault })),
        Effect.catch(mapVaultError),
      ),
    [METHODS.detachVault]: (input: MemoryVaultDetachRequest) =>
      vaults
        .detach(input.vaultId)
        .pipe(Effect.as({ detached: true as const }), Effect.catch(mapVaultError)),
    [METHODS.updateVault]: (input: MemoryVaultUpdateRequest) =>
      vaults.update(input).pipe(
        Effect.map((vault) => ({ vault })),
        Effect.catch(mapVaultError),
      ),
    [METHODS.setBinding]: (input: MemoryVaultSetBindingRequest) =>
      actorPersonId.pipe(
        Effect.flatMap((personId) => vaults.setBinding(input, personId)),
        Effect.map((binding) => ({ binding })),
        Effect.catch(mapVaultError),
      ),
    [METHODS.previewBindingReach]: (input: MemoryVaultPreviewReachRequest) =>
      vaults.previewBindingReach(input).pipe(Effect.catch(mapVaultError)),
    [METHODS.validateVault]: (input: MemoryVaultValidateRequest) =>
      vaults.validateVault(input.vaultId).pipe(
        Effect.map((report) => ({ report })),
        Effect.catch(mapVaultError),
      ),
    [METHODS.setSetupState]: (input: MemoryVaultSetSetupStateRequest) =>
      actorPersonId.pipe(
        Effect.flatMap((personId) => vaults.setSetupState(input, personId)),
        Effect.map((vault) => ({ vault })),
        Effect.catch(mapVaultError),
      ),
    [METHODS.subscribeChanges]: () => vaults.changes,
  };
});
