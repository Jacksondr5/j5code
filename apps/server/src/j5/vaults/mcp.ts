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
import { MemoryVaultService } from "./MemoryVaultService.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService,
  MemoryVaultService,
];
const toolFailure = Schema.Union([MemoryVaultMcpFailure, OrchestratorMcpFailure]);

const VaultListTool = Tool.make("j5_vault_list", {
  description:
    "List Memory Vaults active on this thread, or list files inside one active vault when `vaultId` is given. Returns `rootPath` only on local full-access read-write sessions.",
  parameters: MemoryVaultMcpListInput,
  success: MemoryVaultMcpListResult,
  failure: toolFailure,
  dependencies,
})
  .annotate(Tool.Title, "List Memory Vaults or vault files")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileMemoryVaultsOff);

const VaultSearchTool = Tool.make("j5_vault_search", {
  description:
    "Search durable notes across all active Memory Vaults on this thread (or one `vaultId`) using preset-aware ranking (`para` intent modes or `generic` Markdown). Returns `vaultId`, `relativePath`, `digest`, `lastVerified`, `modifiedAt`, and bounded snippets.",
  parameters: MemoryVaultMcpSearchInput,
  success: MemoryVaultMcpSearchResult,
  failure: toolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Search active Memory Vaults")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileMemoryVaultsOff);

const VaultReadTool = Tool.make("j5_vault_read", {
  description:
    "Read a UTF-8 Markdown or text note from an active Memory Vault with optional line bounds and return its SHA-256 `digest` for safe compare-and-swap updates.",
  parameters: MemoryVaultMcpReadInput,
  success: MemoryVaultMcpReadResult,
  failure: toolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Read a Memory Vault note")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileMemoryVaultsOff);

const VaultWriteTool = Tool.make("j5_vault_write", {
  description:
    "Create, update, move, or delete a UTF-8 text note in an active read-write Memory Vault. Pass `expectedDigest: null` to create a new file, or the exact `digest` from `j5_vault_read` to update, move, or delete. Refuses immutable notes and occupied move destinations.",
  parameters: MemoryVaultMcpWriteInput,
  success: MemoryVaultMcpWriteResult,
  failure: toolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Write, move, or delete a Memory Vault note")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileMemoryVaultsOff);

const VaultValidateTool = Tool.make("j5_vault_validate", {
  description:
    "Run on-demand structural, frontmatter, link, and Git hygiene validation (`vault-doctor`) on an active Memory Vault matching its preset (`para` or `generic`), and update its stored last-checked status.",
  parameters: MemoryVaultMcpValidateInput,
  success: MemoryVaultMcpValidateResult,
  failure: toolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Validate a Memory Vault")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileMemoryVaultsOff);

export const J5MemoryVaultToolkit = Toolkit.make(
  VaultListTool,
  VaultSearchTool,
  VaultReadTool,
  VaultWriteTool,
  VaultValidateTool,
);

const callerThreadId = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) => McpInvocationContext.requireThreadScope(scope, "A Memory Vault tool")),
  Effect.map((scope) => scope.thread.threadId),
);

const handlers = {
  j5_vault_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpList(threadId, input);
    }),
  ),
  j5_vault_search: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpSearch(threadId, input);
    }),
  ),
  j5_vault_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpRead(threadId, input);
    }),
  ),
  j5_vault_write: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpWrite(threadId, input);
    }),
  ),
  j5_vault_validate: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callerThreadId;
      const vaults = yield* MemoryVaultService;
      return yield* vaults.mcpValidate(threadId, input);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof J5MemoryVaultToolkit.tools>;

export const layer = McpToolAccess.toLayer(J5MemoryVaultToolkit, handlers);
