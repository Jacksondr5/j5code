// @effect-diagnostics nodeBuiltinImport:off - lstat, readdir, and realpath enforce the registered-root symlink boundary.
import * as NodeFSP from "node:fs/promises";

import {
  MEMORY_VAULT_MAX_FILES,
  MEMORY_VAULT_MAX_NOTE_BYTES,
  MEMORY_VAULT_MCP_MAX_BYTES,
  MemoryVaultMcpFailure,
  type MemoryVaultMcpFileEntry,
  type MemoryVaultMcpReadResult,
  type MemoryVaultMcpWriteResult,
  type MemoryVaultPreset,
} from "@t3tools/contracts/j5";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as YAML from "yaml";

import {
  isForbiddenVaultRelativePath,
  isPathWithin,
  looksBinary,
  normalizeSafeRelativePath,
  sha256Hex,
} from "../persistence/pathJail.ts";

const WALK_PRUNE_DIRS = new Set([".git", ".obsidian", ".ssh", ".gnupg", ".aws", "node_modules"]);
const DEFAULT_CACHE_MAX_ENTRIES = 500;
const DEFAULT_CACHE_MAX_BYTES = 32 * 1024 * 1024;

const mcpFailure = (code: MemoryVaultMcpFailure["code"], message: string): MemoryVaultMcpFailure =>
  new MemoryVaultMcpFailure({ code, message });

export interface ParsedFrontmatter {
  readonly fields: Readonly<Record<string, string>>;
  readonly immutable: boolean;
  readonly malformed: boolean;
}

function scalarizeFrontmatterValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value)) {
    return value
      .map((item) => scalarizeFrontmatterValue(item))
      .filter((item) => item.length > 0)
      .join(" ");
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>)
      .map((item) => scalarizeFrontmatterValue(item))
      .filter((item) => item.length > 0)
      .join(" ");
  }
  return "";
}

/**
 * Parse YAML frontmatter using the `yaml` package. Strips UTF-8 BOM, supports `---` and `...`
 * closing fences, and preserves typed `immutable` boolean checks even with inline comments.
 */
export function parseVaultFrontmatter(content: string): ParsedFrontmatter | null {
  const withoutBom = content.startsWith("\uFEFF") ? content.slice(1) : content;
  const normalized = withoutBom.replaceAll("\r\n", "\n");
  if (!normalized.startsWith("---\n") && normalized !== "---") return null;
  const rest = normalized.slice(4);
  const closeMatch = /^(\.\.\.|---)\s*$/m.exec(rest);
  if (!closeMatch || closeMatch.index === undefined) {
    return { fields: {}, immutable: false, malformed: true };
  }
  const body = rest.slice(0, closeMatch.index);
  try {
    const parsed: unknown = YAML.parse(body);
    if (parsed === null || parsed === undefined) {
      return { fields: {}, immutable: false, malformed: false };
    }
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      return { fields: {}, immutable: false, malformed: true };
    }
    const record = parsed as Record<string, unknown>;
    const fields: Record<string, string> = {};
    for (const [key, value] of Object.entries(record)) {
      fields[key] = scalarizeFrontmatterValue(value);
    }
    const rawImmutable = record.immutable;
    const immutable =
      rawImmutable === true ||
      (typeof rawImmutable === "string" && rawImmutable.trim().toLowerCase() === "true");
    return { fields, immutable, malformed: false };
  } catch {
    return { fields: {}, immutable: false, malformed: true };
  }
}

/** Fails closed: refuses mutation if `immutable: true` OR frontmatter YAML cannot be parsed. */
function checkFrontmatterMutability(content: string): "mutable" | "immutable" | "malformed" {
  const fm = parseVaultFrontmatter(content);
  if (fm === null) return "mutable";
  if (fm.malformed) return "malformed";
  return fm.immutable ? "immutable" : "mutable";
}

function isParaImmutableCapturePath(relativePath: string): boolean {
  const lower = relativePath.replaceAll("\\", "/").toLowerCase();
  return (
    lower.startsWith("03_resources/source material/") &&
    !lower.endsWith("/readme.md") &&
    lower !== "03_resources/source material/readme.md"
  );
}

export function stripMarkdownCode(content: string): string {
  return content.replace(/^(```|~~~)[\s\S]*?^\1\s*$/gm, "").replace(/`[^`\n]+`/g, "");
}

export interface CachedNoteMeta {
  readonly mtimeMs: number;
  readonly byteLength: number;
  readonly text: string;
  readonly digest: string;
  readonly frontmatter: ParsedFrontmatter | null;
}

export interface VaultSearchCache {
  readonly entries: Map<string, CachedNoteMeta>;
  totalBytes: number;
  readonly maxEntries: number;
  readonly maxBytes: number;
}

export const createVaultSearchCache = (options?: {
  readonly maxEntries?: number;
  readonly maxBytes?: number;
}): VaultSearchCache => ({
  entries: new Map(),
  totalBytes: 0,
  maxEntries: options?.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES,
  maxBytes: options?.maxBytes ?? DEFAULT_CACHE_MAX_BYTES,
});

export function getCachedVaultNote(
  cache: VaultSearchCache,
  key: string,
  mtimeMs: number,
  byteLength: number,
): CachedNoteMeta | null {
  const existing = cache.entries.get(key);
  if (
    existing === undefined ||
    existing.mtimeMs !== mtimeMs ||
    existing.byteLength !== byteLength
  ) {
    return null;
  }
  // Refresh LRU order.
  cache.entries.delete(key);
  cache.entries.set(key, existing);
  return existing;
}

export function putCachedVaultNote(
  cache: VaultSearchCache,
  key: string,
  meta: CachedNoteMeta,
): void {
  const previous = cache.entries.get(key);
  if (previous !== undefined) {
    cache.totalBytes -= previous.byteLength;
    cache.entries.delete(key);
  }
  if (meta.byteLength > cache.maxBytes) return;
  cache.entries.set(key, meta);
  cache.totalBytes += meta.byteLength;
  while (cache.entries.size > cache.maxEntries || cache.totalBytes > cache.maxBytes) {
    const oldestKey = cache.entries.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = cache.entries.get(oldestKey);
    cache.entries.delete(oldestKey);
    if (oldest !== undefined) cache.totalBytes -= oldest.byteLength;
  }
}

function invalidateVaultCacheEntry(
  cache: VaultSearchCache,
  vaultId: string,
  relativePath: string,
): void {
  const key = `${vaultId}\0${relativePath}`;
  const existing = cache.entries.get(key);
  if (existing !== undefined) {
    cache.totalBytes -= existing.byteLength;
    cache.entries.delete(key);
  }
}

export function clearVaultCacheForVault(cache: VaultSearchCache, vaultId: string): void {
  const prefix = `${vaultId}\0`;
  for (const [key, entry] of cache.entries) {
    if (key.startsWith(prefix)) {
      cache.totalBytes -= entry.byteLength;
      cache.entries.delete(key);
    }
  }
}

/**
 * Verify that the registered vault root still resolves to the exact canonical directory recorded
 * at registration time (never silently following a swapped root symlink).
 */
export const assertRegisteredVaultRoot = (
  fileSystem: FileSystem.FileSystem,
  registeredRoot: string,
): Effect.Effect<string, MemoryVaultMcpFailure> =>
  fileSystem.realPath(registeredRoot).pipe(
    Effect.mapError(() =>
      mcpFailure("vault_missing", "The Memory Vault directory does not exist on disk."),
    ),
    Effect.flatMap((realRoot) => {
      if (realRoot !== registeredRoot) {
        return Effect.fail(
          mcpFailure(
            "vault_missing",
            "The Memory Vault root path no longer matches its registered directory.",
          ),
        );
      }
      return fileSystem.stat(realRoot).pipe(
        Effect.mapError(() =>
          mcpFailure("vault_missing", "The Memory Vault directory could not be inspected."),
        ),
        Effect.flatMap((info) =>
          info.type === "Directory"
            ? Effect.succeed(realRoot)
            : Effect.fail(mcpFailure("vault_missing", "The Memory Vault root is not a directory.")),
        ),
      );
    }),
  );

export interface SafeVaultTarget {
  readonly safeRel: string;
  readonly targetPath: string;
  readonly resolvedPath: string;
  readonly resolvedRel: string;
  readonly exists: boolean;
  readonly isSymlinkLeaf: boolean;
  readonly isFile: boolean;
  readonly isDirectory: boolean;
}

const formatMtimeIso = (mtimeMs: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(mtimeMs));

const isEnoent = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";

/**
 * Inspect every path segment from `registeredRoot` to `relativePath` using `lstat` so dangling
 * symlinks, parent symlinks escaping the vault, and restricted segments are rejected uniformly
 * across reads, writes, moves, deletes, and PARA conversion scaffolding.
 */
export const assertSafeVaultPath = Effect.fn("j5.vaults.assertSafeVaultPath")(function* (input: {
  readonly path: Path.Path;
  readonly registeredRoot: string;
  readonly relativePath: string;
}): Effect.fn.Return<SafeVaultTarget, MemoryVaultMcpFailure> {
  const safeRel = normalizeSafeRelativePath(input.path, input.relativePath);
  if (safeRel === null || isForbiddenVaultRelativePath(safeRel)) {
    return yield* mcpFailure(
      "invalid_path",
      "Path must stay within the Memory Vault and cannot target restricted paths.",
    );
  }
  const targetPath = input.path.resolve(input.registeredRoot, safeRel);
  if (!isPathWithin(input.path, input.registeredRoot, targetPath)) {
    return yield* mcpFailure("invalid_path", "Path cannot leave the Memory Vault.");
  }

  const segments = safeRel.split("/").filter(Boolean);
  let cursor = input.registeredRoot;
  let resolvedCursor = input.registeredRoot;
  let exists = true;
  let isSymlinkLeaf = false;
  let isFile = false;
  let isDirectory = false;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const isLeaf = i === segments.length - 1;
    cursor = input.path.join(cursor, seg);
    const lstatResult = yield* Effect.tryPromise({
      try: () => NodeFSP.lstat(cursor),
      catch: (error): "enoent" | "io" => (isEnoent(error) ? "enoent" : "io"),
    }).pipe(Effect.result);

    if (Result.isFailure(lstatResult)) {
      if (lstatResult.failure === "enoent") {
        exists = false;
        resolvedCursor = input.path.join(resolvedCursor, ...segments.slice(i));
        break;
      }
      return yield* mcpFailure("operation_failed", "Could not inspect target path.");
    }

    const linfo = lstatResult.success;
    if (linfo.isSymbolicLink()) {
      if (isLeaf) isSymlinkLeaf = true;
      const realResult = yield* Effect.tryPromise({
        try: () => NodeFSP.realpath(cursor),
        catch: () => "dangling" as const,
      }).pipe(Effect.result);
      if (Result.isFailure(realResult)) {
        return yield* mcpFailure(
          "invalid_path",
          "Dangling symlinks are not allowed inside a Memory Vault.",
        );
      }
      const realSeg = realResult.success;
      if (!isPathWithin(input.path, input.registeredRoot, realSeg)) {
        return yield* mcpFailure("invalid_path", "Symlinks cannot leave the Memory Vault.");
      }
      const relOfReal = input.path.relative(input.registeredRoot, realSeg).replaceAll("\\", "/");
      if (isForbiddenVaultRelativePath(relOfReal)) {
        return yield* mcpFailure("invalid_path", "Target resolves to a restricted path.");
      }
      resolvedCursor = realSeg;
      if (isLeaf) {
        const targetStat = yield* Effect.tryPromise({
          try: () => NodeFSP.stat(realSeg),
          catch: () => mcpFailure("operation_failed", "Could not inspect symlink target."),
        });
        isFile = targetStat.isFile();
        isDirectory = targetStat.isDirectory();
      }
    } else {
      resolvedCursor = input.path.join(resolvedCursor, seg);
      if (isLeaf) {
        isFile = linfo.isFile();
        isDirectory = linfo.isDirectory();
      }
    }
  }

  if (!isPathWithin(input.path, input.registeredRoot, resolvedCursor)) {
    return yield* mcpFailure("invalid_path", "Resolved path cannot leave the Memory Vault.");
  }
  const resolvedRel = input.path
    .relative(input.registeredRoot, resolvedCursor)
    .replaceAll("\\", "/");
  if (isForbiddenVaultRelativePath(resolvedRel)) {
    return yield* mcpFailure("invalid_path", "Target resolves to a restricted path.");
  }

  return {
    safeRel,
    targetPath,
    resolvedPath: resolvedCursor,
    resolvedRel,
    exists,
    isSymlinkLeaf,
    isFile,
    isDirectory,
  };
});

export interface WalkedVaultFile {
  readonly relativePath: string;
  readonly realPath: string;
  readonly byteLength: number;
  readonly modifiedAt: string | null;
  readonly mtimeMs: number;
}

/**
 * Recursive vault directory walker that prunes `.git`, `.obsidian`, `.ssh`, and `node_modules`
 * before descending, enforces registered-root symlink containment, and supports starting inside
 * an optional `prefix` before applying `maxFiles`.
 */
export const walkSafeVaultFiles = Effect.fn("j5.vaults.walkSafeVaultFiles")(function* (input: {
  readonly path: Path.Path;
  readonly registeredRoot: string;
  readonly maxFiles: number;
  readonly prefix?: string | undefined;
}): Effect.fn.Return<
  { readonly files: ReadonlyArray<WalkedVaultFile>; readonly truncated: boolean },
  MemoryVaultMcpFailure
> {
  let startDir = input.registeredRoot;
  let startRelPrefix = "";

  if (input.prefix !== undefined && input.prefix.trim().length > 0) {
    const cleaned = input.prefix.trim().replace(/^\/+|\/+$/g, "");
    if (cleaned.length > 0) {
      const checked = yield* assertSafeVaultPath({
        path: input.path,
        registeredRoot: input.registeredRoot,
        relativePath: cleaned,
      });
      if (!checked.exists) {
        return { files: [], truncated: false };
      }
      if (checked.isFile) {
        const stat = yield* Effect.tryPromise({
          try: () => NodeFSP.stat(checked.resolvedPath),
          catch: () => mcpFailure("operation_failed", "Could not stat file."),
        });
        return {
          files: [
            {
              relativePath: checked.safeRel,
              realPath: checked.resolvedPath,
              byteLength: stat.size,
              modifiedAt: formatMtimeIso(stat.mtimeMs),
              mtimeMs: stat.mtimeMs,
            },
          ],
          truncated: false,
        };
      }
      if (!checked.isDirectory) {
        return { files: [], truncated: false };
      }
      startDir = checked.resolvedPath;
      startRelPrefix = checked.safeRel;
    }
  }

  const files: Array<WalkedVaultFile> = [];
  const visitedRealDirs = new Set<string>([startDir]);
  let truncated = false;

  const visitDir = async (dirPath: string, relDir: string): Promise<void> => {
    if (truncated) return;
    let dirents: Array<import("node:fs").Dirent>;
    try {
      dirents = await NodeFSP.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of dirents) {
      if (truncated) return;
      const lowerName = entry.name.toLowerCase();
      if (entry.isDirectory() && WALK_PRUNE_DIRS.has(lowerName)) continue;

      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (isForbiddenVaultRelativePath(relPath)) continue;

      const fullPath = input.path.join(dirPath, entry.name);
      if (entry.isSymbolicLink()) {
        let realTarget: string;
        try {
          realTarget = await NodeFSP.realpath(fullPath);
        } catch {
          continue;
        }
        if (!isPathWithin(input.path, input.registeredRoot, realTarget)) continue;
        const resolvedRel = input.path
          .relative(input.registeredRoot, realTarget)
          .replaceAll("\\", "/");
        if (isForbiddenVaultRelativePath(resolvedRel)) continue;

        let stat: import("node:fs").Stats;
        try {
          stat = await NodeFSP.stat(realTarget);
        } catch {
          continue;
        }
        if (stat.isDirectory()) {
          if (visitedRealDirs.has(realTarget)) continue;
          visitedRealDirs.add(realTarget);
          await visitDir(realTarget, relPath);
        } else if (stat.isFile()) {
          if (files.length >= input.maxFiles) {
            truncated = true;
            return;
          }
          files.push({
            relativePath: relPath,
            realPath: realTarget,
            byteLength: stat.size,
            modifiedAt: formatMtimeIso(stat.mtimeMs),
            mtimeMs: stat.mtimeMs,
          });
        }
      } else if (entry.isDirectory()) {
        if (visitedRealDirs.has(fullPath)) continue;
        visitedRealDirs.add(fullPath);
        await visitDir(fullPath, relPath);
      } else if (entry.isFile()) {
        if (files.length >= input.maxFiles) {
          truncated = true;
          return;
        }
        let stat: import("node:fs").Stats;
        try {
          stat = await NodeFSP.stat(fullPath);
        } catch {
          continue;
        }
        files.push({
          relativePath: relPath,
          realPath: fullPath,
          byteLength: stat.size,
          modifiedAt: formatMtimeIso(stat.mtimeMs),
          mtimeMs: stat.mtimeMs,
        });
      }
    }
  };

  yield* Effect.tryPromise({
    try: () => visitDir(startDir, startRelPrefix),
    catch: () => mcpFailure("operation_failed", "The Memory Vault directory could not be scanned."),
  });

  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return { files, truncated };
});

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${escaped}$`, "i");
}

export const listVaultFiles = Effect.fn("j5.vaults.listVaultFiles")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly registeredRoot: string;
  readonly prefix?: string | undefined;
  readonly glob?: string | undefined;
  readonly limit?: number | undefined;
}): Effect.fn.Return<
  {
    readonly files: ReadonlyArray<MemoryVaultMcpFileEntry>;
    readonly truncated: boolean;
    readonly warning?: string | undefined;
  },
  MemoryVaultMcpFailure
> {
  const realRoot = yield* assertRegisteredVaultRoot(input.fileSystem, input.registeredRoot);
  const walked = yield* walkSafeVaultFiles({
    path: input.path,
    registeredRoot: realRoot,
    maxFiles: MEMORY_VAULT_MAX_FILES,
    prefix: input.prefix,
  });

  let warning: string | undefined;
  let truncated = walked.truncated;
  if (walked.truncated) {
    warning = `Vault traversal hit the ${MEMORY_VAULT_MAX_FILES}-file cap; narrow with prefix or glob.`;
  }

  let filtered = walked.files;
  if (input.glob !== undefined && input.glob.trim().length > 0) {
    const matcher = globToRegExp(input.glob.trim());
    filtered = filtered.filter((file) => matcher.test(file.relativePath));
  }

  const limit = Math.max(1, Math.min(input.limit ?? 200, 500));
  if (filtered.length > limit) {
    truncated = true;
    filtered = filtered.slice(0, limit);
  }

  return {
    files: filtered.map((file) => ({
      path: file.relativePath,
      byteLength: file.byteLength,
      modifiedAt: file.modifiedAt,
    })),
    truncated,
    ...(warning !== undefined ? { warning } : {}),
  };
});

export const readVaultFile = Effect.fn("j5.vaults.readVaultFile")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly vaultId: string;
  readonly registeredRoot: string;
  readonly relativePath: string;
  readonly startLine?: number | undefined;
  readonly maxLines?: number | undefined;
  readonly maxBytes?: number | undefined;
}): Effect.fn.Return<MemoryVaultMcpReadResult, MemoryVaultMcpFailure> {
  const realRoot = yield* assertRegisteredVaultRoot(input.fileSystem, input.registeredRoot);
  const checked = yield* assertSafeVaultPath({
    path: input.path,
    registeredRoot: realRoot,
    relativePath: input.relativePath,
  });
  if (!checked.exists) {
    return yield* mcpFailure("not_found", `File '${checked.safeRel}' was not found in this vault.`);
  }
  if (!checked.isFile) {
    return yield* mcpFailure("invalid_path", `'${checked.safeRel}' is not a regular file.`);
  }

  const stat = yield* input.fileSystem
    .stat(checked.resolvedPath)
    .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not stat file.")));
  const byteLength = Number(stat.size);
  if (byteLength > MEMORY_VAULT_MAX_NOTE_BYTES) {
    return yield* mcpFailure(
      "too_large",
      `File '${checked.safeRel}' exceeds the ${MEMORY_VAULT_MAX_NOTE_BYTES / (1024 * 1024)} MB limit.`,
    );
  }

  const bytes = yield* input.fileSystem
    .readFile(checked.resolvedPath)
    .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not read file.")));
  if (looksBinary(bytes)) {
    return yield* mcpFailure(
      "binary_file",
      `File '${checked.safeRel}' appears to be binary; only UTF-8 text files are supported.`,
    );
  }

  const fullText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // Hash raw bytes consistently across read, search, and write so UTF-8 BOMs never mismatch CAS digests.
  const digest = sha256Hex(bytes);
  const allLines = fullText.split(/\r?\n/);
  const totalLines = allLines.length;

  const startLine = Math.max(1, Math.min(input.startLine ?? 1, Math.max(1, totalLines)));
  const maxLines = input.maxLines ?? totalLines;
  const endLine = Math.min(totalLines, startLine + maxLines - 1);
  let sliceText = startLine > endLine ? "" : allLines.slice(startLine - 1, endLine).join("\n");
  let truncated = startLine > 1 || endLine < totalLines;

  const cap = Math.max(
    256,
    Math.min(input.maxBytes ?? MEMORY_VAULT_MCP_MAX_BYTES, MEMORY_VAULT_MCP_MAX_BYTES),
  );
  const encoded = new TextEncoder().encode(sliceText);
  let returnedText = sliceText;
  if (encoded.byteLength > cap) {
    returnedText = new TextDecoder("utf-8", { fatal: false }).decode(encoded.subarray(0, cap));
    truncated = true;
  }

  return {
    vaultId: input.vaultId,
    path: checked.safeRel,
    digest,
    byteLength,
    totalLines,
    startLine,
    endLine,
    truncated,
    content: returnedText,
  };
});

export const mutateVaultFile = Effect.fn("j5.vaults.mutateVaultFile")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly vaultId: string;
  readonly registeredRoot: string;
  readonly preset: MemoryVaultPreset;
  readonly op: "write" | "move" | "delete";
  readonly relativePath: string;
  readonly expectedDigest: string | null;
  readonly content?: string | undefined;
  readonly destinationRelativePath?: string | undefined;
  readonly cache?: VaultSearchCache | undefined;
}): Effect.fn.Return<MemoryVaultMcpWriteResult, MemoryVaultMcpFailure> {
  const realRoot = yield* assertRegisteredVaultRoot(input.fileSystem, input.registeredRoot);
  const checked = yield* assertSafeVaultPath({
    path: input.path,
    registeredRoot: realRoot,
    relativePath: input.relativePath,
  });

  let existingText: string | null = null;
  let existingDigest: string | null = null;
  if (checked.exists) {
    if (!checked.isFile) {
      return yield* mcpFailure("invalid_path", `'${checked.safeRel}' is not a regular file.`);
    }
    if (checked.isSymlinkLeaf && input.op !== "write") {
      return yield* mcpFailure("invalid_path", "Symlinks cannot be moved or deleted.");
    }
    const existingStat = yield* input.fileSystem
      .stat(checked.resolvedPath)
      .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not stat existing file.")));
    if (Number(existingStat.size) > MEMORY_VAULT_MAX_NOTE_BYTES) {
      return yield* mcpFailure(
        "too_large",
        `File '${checked.safeRel}' exceeds the ${MEMORY_VAULT_MAX_NOTE_BYTES / (1024 * 1024)} MB note size limit.`,
      );
    }
    const bytes = yield* input.fileSystem
      .readFile(checked.resolvedPath)
      .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not read existing file.")));
    if (looksBinary(bytes)) {
      return yield* mcpFailure(
        "binary_file",
        `File '${checked.safeRel}' is binary and cannot be mutated via text tools.`,
      );
    }
    existingText = new TextDecoder().decode(bytes);
    existingDigest = sha256Hex(bytes);
  }

  const assertMutableExisting = () => {
    if (existingText !== null) {
      const mutability = checkFrontmatterMutability(existingText);
      if (mutability === "immutable") {
        return Effect.fail(
          mcpFailure(
            "immutable_note",
            `Note '${checked.safeRel}' is marked immutable: true and cannot be modified or deleted.`,
          ),
        );
      }
      if (mutability === "malformed") {
        return Effect.fail(
          mcpFailure(
            "immutable_note",
            `Note '${checked.safeRel}' has unparseable YAML frontmatter; refusing mutation until repaired.`,
          ),
        );
      }
      if (
        input.preset === "para" &&
        (isParaImmutableCapturePath(checked.safeRel) ||
          isParaImmutableCapturePath(checked.resolvedRel))
      ) {
        return Effect.fail(
          mcpFailure(
            "immutable_note",
            `Capture '${checked.safeRel}' under 03_Resources/Source Material/ is immutable; create a new timestamped capture instead.`,
          ),
        );
      }
    }
    return Effect.void;
  };

  if (input.op === "write") {
    if (input.content === undefined) {
      return yield* mcpFailure("invalid_request", "content is required when op is 'write'.");
    }
    const contentBytes = new TextEncoder().encode(input.content);
    const byteLength = contentBytes.byteLength;
    if (byteLength > MEMORY_VAULT_MAX_NOTE_BYTES) {
      return yield* mcpFailure(
        "too_large",
        `Content exceeds the ${MEMORY_VAULT_MAX_NOTE_BYTES / (1024 * 1024)} MB note size limit.`,
      );
    }
    if (checked.exists) {
      if (input.expectedDigest === null) {
        return yield* mcpFailure(
          "already_exists",
          `File '${checked.safeRel}' already exists. Pass expectedDigest from j5_vault_read to update it.`,
        );
      }
      if (input.expectedDigest !== existingDigest) {
        return yield* mcpFailure(
          "stale_digest",
          `File '${checked.safeRel}' changed since you read it. Call j5_vault_read again and reapply your edit.`,
        );
      }
      yield* assertMutableExisting();
    } else if (input.expectedDigest !== null) {
      return yield* mcpFailure(
        "not_found",
        `File '${checked.safeRel}' does not exist; pass expectedDigest: null to create a new file.`,
      );
    }

    yield* writeFileStringAtomically({
      filePath: checked.resolvedPath,
      contents: input.content,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, input.fileSystem),
      Effect.provideService(Path.Path, input.path),
      Effect.mapError(() => mcpFailure("operation_failed", "Could not write note atomically.")),
    );

    if (input.cache) invalidateVaultCacheEntry(input.cache, input.vaultId, checked.safeRel);

    return {
      vaultId: input.vaultId,
      op: "write",
      path: checked.safeRel,
      digest: sha256Hex(contentBytes),
    };
  }

  if (!checked.exists || existingDigest === null) {
    return yield* mcpFailure("not_found", `File '${checked.safeRel}' was not found in this vault.`);
  }
  if (input.expectedDigest === null || input.expectedDigest !== existingDigest) {
    return yield* mcpFailure(
      "stale_digest",
      `expectedDigest does not match current content of '${checked.safeRel}'. Call j5_vault_read first.`,
    );
  }
  yield* assertMutableExisting();

  if (input.op === "delete") {
    yield* input.fileSystem
      .remove(checked.targetPath, { recursive: false })
      .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not delete file.")));
    if (input.cache) invalidateVaultCacheEntry(input.cache, input.vaultId, checked.safeRel);
    return {
      vaultId: input.vaultId,
      op: "delete",
      path: checked.safeRel,
      digest: null,
    };
  }

  if (input.destinationRelativePath === undefined) {
    return yield* mcpFailure("invalid_request", "destination is required when op is 'move'.");
  }
  const destChecked = yield* assertSafeVaultPath({
    path: input.path,
    registeredRoot: realRoot,
    relativePath: input.destinationRelativePath,
  });
  if (destChecked.exists) {
    return yield* mcpFailure(
      "destination_exists",
      `Destination '${destChecked.safeRel}' already exists; move refuses to overwrite.`,
    );
  }

  yield* input.fileSystem
    .makeDirectory(input.path.dirname(destChecked.resolvedPath), { recursive: true })
    .pipe(
      Effect.mapError(() => mcpFailure("operation_failed", "Could not create destination folder.")),
    );
  yield* input.fileSystem
    .rename(checked.targetPath, destChecked.resolvedPath)
    .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not move file.")));

  if (input.cache) {
    invalidateVaultCacheEntry(input.cache, input.vaultId, checked.safeRel);
    invalidateVaultCacheEntry(input.cache, input.vaultId, destChecked.safeRel);
  }

  return {
    vaultId: input.vaultId,
    op: "move",
    path: checked.safeRel,
    destination: destChecked.safeRel,
    digest: existingDigest,
  };
});
