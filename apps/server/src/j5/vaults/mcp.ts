import { OrchestratorMcpFailure } from "@t3tools/contracts";
import {
  MemoryVaultMcpFailure,
  MemoryVaultMcpListInput,
  MemoryVaultMcpListResult,
  MemoryVaultMcpReadInput,
  MemoryVaultMcpReadResult,
  MemoryVaultMcpSearchInput,
  MemoryVaultMcpSearchResult,
  MemoryVaultMcpValidateInput,
  MemoryVaultMcpValidateResult,
  MemoryVaultMcpWriteInput,
  MemoryVaultMcpWriteResult,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { makeAgentPersonaLibrary } from "../agents/agentPersonaLibrary.ts";
import { resolveAgentPersonaRuntime } from "../agents/agentPersonaRuntime.ts";
import { MemoryVaultService, type MemoryVaultCallerPolicy } from "./MemoryVaultService.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService,
  MemoryVaultService,
];

const failure = Schema.Union([MemoryVaultMcpFailure, OrchestratorMcpFailure]);

const VaultListTool = Tool.make("j5_vault_list", {
  description:
    "List active Memory Vaults for this thread (omit vaultId), or list files inside one active vault (pass vaultId with optional prefix/glob).",
  parameters: MemoryVaultMcpListInput,
  success: MemoryVaultMcpListResult,
  failure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List Memory Vaults or files")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const VaultSearchTool = Tool.make("j5_vault_search", {
  description:
    "Search Markdown notes across one or all active Memory Vaults with frontmatter-aware ranking, returning vaultId, relativePath, digest, lastVerified separately from modifiedAt, and snippets.",
  parameters: MemoryVaultMcpSearchInput,
  success: MemoryVaultMcpSearchResult,
  failure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Search Memory Vaults")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const VaultReadTool = Tool.make("j5_vault_read", {
  description:
    "Read a UTF-8 note inside an active Memory Vault by relative path, returning bounded text, truncation metadata, and its SHA-256 digest for compare-and-swap writes.",
  parameters: MemoryVaultMcpReadInput,
  success: MemoryVaultMcpReadResult,
  failure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Read a Memory Vault note")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const VaultWriteTool = Tool.make("j5_vault_write", {
  description:
    "Write, move, or delete a note in an active read_write Memory Vault using compare-and-swap expectedDigest (null for create-only). Refuses immutable notes, occupied move destinations, directories, and restricted paths.",
  parameters: MemoryVaultMcpWriteInput,
  success: MemoryVaultMcpWriteResult,
  failure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Mutate a Memory Vault note")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const VaultValidateTool = Tool.make("j5_vault_validate", {
  description:
    "Run on-demand structural, frontmatter, link, and Git hygiene validation on an active Memory Vault according to its preset.",
  parameters: MemoryVaultMcpValidateInput,
  success: MemoryVaultMcpValidateResult,
  failure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Validate a Memory Vault")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const J5MemoryVaultToolkit = Toolkit.make(
  VaultListTool,
  VaultSearchTool,
  VaultReadTool,
  VaultWriteTool,
  VaultValidateTool,
);

const callerScope = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) => McpInvocationContext.requireThreadScope(scope, "A Memory Vault tool")),
);

/**
 * Resolve the calling thread's effective platform sandbox policy (Memory Vaults AC10 & AC17).
 * Clamps on explicit `RuntimePolicyV2` `readOnly` sandbox or plan mode — never on Codex's
 * `approval-required` adapter fallback so ordinary Supervised threads keep `read_write`.
 */
const resolveCallerPolicy = Effect.fn("j5.vaults.mcp.resolveCallerPolicy")(function* () {
  const scope = yield* callerScope;
  const threadManagement = yield* ThreadManagementService;
  const projection = yield* threadManagement.getThreadProjection(scope.thread.threadId).pipe(
    Effect.mapError(
      (error) =>
        new MemoryVaultMcpFailure({
          code: "operation_failed",
          message: `Could not load calling thread '${scope.thread.threadId}': ${error.message}`,
        }),
    ),
  );
  const thread = projection.thread;
  let sandboxType: string | undefined;
  if (thread.agentPersonaAssignment !== undefined) {
    const libraryResult = yield* Effect.result(makeAgentPersonaLibrary);
    if (libraryResult._tag === "Success") {
      const runtimeResult = yield* Effect.result(
        resolveAgentPersonaRuntime(thread, libraryResult.success),
      );
      if (runtimeResult._tag === "Success") {
        const policy = runtimeResult.success as {
          readonly sandboxPolicy?: { readonly type?: string };
        };
        sandboxType = policy.sandboxPolicy?.type;
      } else {
        // Fail closed to read-only if the persona's snapshot cannot be resolved.
        sandboxType = "readOnly";
      }
    } else {
      sandboxType = "readOnly";
    }
  }
  const readOnlySandbox = sandboxType === "readOnly" || thread.interactionMode === "plan";
  const allowLocalRootPath =
    !readOnlySandbox && sandboxType === undefined && thread.runtimeMode === "full-access";

  return {
    threadId: scope.thread.threadId,
    readOnlySandbox,
    allowLocalRootPath,
  } satisfies MemoryVaultCallerPolicy;
});

const handlers = {
  j5_vault_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const caller = yield* resolveCallerPolicy();
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpList(caller, input);
    }),
  ),
  j5_vault_search: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const caller = yield* resolveCallerPolicy();
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpSearch(caller, input);
    }),
  ),
  j5_vault_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const caller = yield* resolveCallerPolicy();
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpRead(caller, input);
    }),
  ),
  j5_vault_write: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const caller = yield* resolveCallerPolicy();
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpWrite(caller, input);
    }),
  ),
  j5_vault_validate: McpToolAccess.readsAsCaller(({ vaultId }) =>
    Effect.gen(function* () {
      const caller = yield* resolveCallerPolicy();
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpValidate(caller, vaultId);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof J5MemoryVaultToolkit.tools>;

export const layer = McpToolAccess.toLayer(J5MemoryVaultToolkit, handlers);
