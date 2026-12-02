// @effect-diagnostics nodeBuiltinImport:off - git status/ls-files and realpath operations run on the local vault directory.
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";

import {
  MEMORY_VAULT_MAX_FILES,
  MEMORY_VAULT_MAX_NOTE_BYTES,
  MEMORY_VAULT_MCP_MAX_BYTES,
  MemoryVaultMcpFailure,
  MemoryVaultMcpSearchHit,
  type MemoryVaultDoctorIssue,
  type MemoryVaultDoctorReport,
  type MemoryVaultGitStatus,
  type MemoryVaultMcpFileEntry,
  type MemoryVaultMcpReadResult,
  type MemoryVaultMcpWriteResult,
  type MemoryVaultPreset,
  type MemoryVaultSearchMode,
} from "@t3tools/contracts/j5";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  isForbiddenVaultRelativePath,
  isPathWithin,
  looksBinary,
  normalizeSafeRelativePath,
  resolveNearestExistingAncestor,
  sha256Hex,
} from "../persistence/pathJail.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);
const encodeSearchHitJson = Schema.encodeSync(Schema.fromJsonString(MemoryVaultMcpSearchHit));

const decodeUriComponentSafe = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const TOKEN_RE = /[A-Za-z0-9][A-Za-z0-9_.:/#-]*/g;
const IDENTIFIER_RE = /(?:[A-Z][A-Z0-9]+-\d+|#[0-9]{2,}|\b[0-9a-f]{7,40}\b)/gi;

const PARA_ROOTS = [
  "00_Inbox",
  "01_Projects",
  "02_Areas",
  "03_Resources",
  "04_Archive",
  "05_Attachments",
  "06_Metadata",
] as const;

const PARA_ALLOWED_TOP_LEVEL = new Set<string>([
  ...PARA_ROOTS,
  "AGENTS.md",
  "CLAUDE.md",
  "LICENSE",
  "README.md",
  "package.json",
  "BOOTSTRAP.md",
  "FIRST_RUN",
  "_setup",
  ".claude",
  ".git",
  ".gitignore",
  ".scripts",
  ".obsidian",
  ".DS_Store",
  ".tmp",
  ".worktrees",
  "node_modules",
]);

const PARA_REQUIRED_FIELDS: Readonly<Record<string, ReadonlyArray<string>>> = {
  daily: ["type", "date", "status", "owner", "sensitivity"],
  project: ["type", "title", "status", "created", "updated", "owner", "sensitivity"],
  area: ["type", "title", "status", "created", "updated", "owner", "sensitivity"],
  context: ["type", "title", "status", "created", "updated", "owner", "sensitivity"],
  meeting: ["type", "title", "date", "status", "owner", "sensitivity"],
  decision: ["type", "title", "status", "created", "owner", "sensitivity"],
  research: ["type", "title", "status", "created", "owner", "sensitivity"],
  reference: ["type", "title", "status", "created", "owner", "sensitivity"],
  "source-capture": ["type", "source_type", "captured_at", "sensitivity", "immutable"],
  "source-index": ["type", "title", "status", "owner", "sensitivity"],
  note: ["type", "title", "status", "owner", "sensitivity"],
  "prepared-prompt": ["type", "title", "date", "status", "work_ownership", "sensitivity"],
};

const PARA_FRONTMATTER_SPECS: ReadonlyArray<{
  readonly dir: string;
  readonly pathSegment?: string;
  readonly onlyReadme?: boolean;
  readonly expectType: string;
}> = [
  { dir: "00_Inbox/Daily", expectType: "daily" },
  { dir: "00_Inbox/Prepared Prompts", expectType: "prepared-prompt" },
  { dir: "01_Projects", pathSegment: "Prepared Prompts", expectType: "prepared-prompt" },
  { dir: "01_Projects", onlyReadme: true, expectType: "project" },
  { dir: "02_Areas", onlyReadme: true, expectType: "area" },
  { dir: "06_Metadata/Context", expectType: "context" },
  { dir: "03_Resources/Source Material", expectType: "source-capture" },
];

const SEARCH_SKIP_PARTS_COMMON = new Set([".git", ".obsidian", ".ssh", "node_modules"]);
const SEARCH_SKIP_PARTS_PARA = new Set(["05_Attachments", "State"]);
const PREPARATION_TERMS = new Set(["prompt", "prepared", "handoff", "pair", "session"]);

export interface ParsedFrontmatter {
  readonly fields: Readonly<Record<string, string>>;
  readonly malformed: boolean;
}

/** Parse simple key/value YAML frontmatter used by Markdown/Obsidian/fh-memory notes. */
function parseVaultFrontmatter(content: string): ParsedFrontmatter | null {
  const normalized = content.replaceAll("\r\n", "\n");
  if (!normalized.startsWith("---\n")) return null;
  const end = normalized.indexOf("\n---", 4);
  if (end === -1) return { fields: {}, malformed: true };
  const body = normalized.slice(4, end);
  const fields: Record<string, string> = {};
  let currentKey: string | null = null;
  let malformed = false;
  for (const line of body.split("\n")) {
    if (/^\s*#/.test(line) || line.trim() === "") continue;
    const kv = /^([A-Za-z0-9_-]+):(.*)$/.exec(line);
    if (kv) {
      currentKey = kv[1]!;
      fields[currentKey] = kv[2]!.trim().replace(/^['"]|['"]$/g, "");
    } else if (/^\s+-\s/.test(line) && currentKey !== null) {
      fields[currentKey] = `${fields[currentKey] ?? ""} ${line.trim()}`.trim();
    } else if (/^\s+\S/.test(line) && currentKey !== null) {
      // Nested scalar or block continuation under currentKey is tolerated.
    } else {
      malformed = true;
    }
  }
  return { fields, malformed };
}

function isImmutableFrontmatter(content: string): boolean {
  const fm = parseVaultFrontmatter(content);
  if (fm === null || fm.malformed) return false;
  return fm.fields.immutable?.trim().toLowerCase() === "true";
}

function isParaImmutableCapturePath(relativePath: string): boolean {
  const normalized = relativePath.replaceAll("\\", "/");
  return (
    normalized.startsWith("03_Resources/Source Material/") &&
    !normalized.endsWith("/README.md") &&
    normalized !== "03_Resources/Source Material/README.md"
  );
}

function stripCodeBlocks(content: string): string {
  return content.replace(/^(```|~~~)[\s\S]*?^\1\s*$/gm, "");
}

function noteTitle(
  relativePath: string,
  text: string,
  fields: Readonly<Record<string, string>>,
): string {
  if (fields.title && fields.title.trim().length > 0) return fields.title.trim();
  const heading = /^#\s+(.+)$/m.exec(text);
  if (heading?.[1]) return heading[1].trim();
  const base = relativePath.split("/").at(-1) ?? relativePath;
  return base.replace(/\.md$/i, "");
}

function buildSnippet(text: string, phrase: string, terms: ReadonlyArray<string>): string {
  const lowered = text.toLowerCase();
  const positions: Array<number> = [];
  if (phrase) {
    const idx = lowered.indexOf(phrase);
    if (idx >= 0) positions.push(idx);
  }
  for (const term of terms) {
    const idx = lowered.indexOf(term);
    if (idx >= 0) positions.push(idx);
  }
  const start = Math.max(0, (positions.length > 0 ? Math.min(...positions) : 0) - 100);
  return text
    .slice(start, start + 340)
    .replace(/\s+/g, " ")
    .trim();
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replaceAll("\u0000", ".*");
  return new RegExp(`^${escaped}$`, "i");
}

const mcpFailure = (code: MemoryVaultMcpFailure["code"], message: string) =>
  new MemoryVaultMcpFailure({ code, message });

interface CachedNoteMeta {
  readonly mtimeMs: number;
  readonly byteLength: number;
  readonly text: string;
  readonly digest: string;
  readonly frontmatter: ParsedFrontmatter | null;
}

export interface VaultSearchCache {
  readonly entries: Map<string, CachedNoteMeta>;
}

export const createVaultSearchCache = (): VaultSearchCache => ({
  entries: new Map(),
});

const resolveVaultRealRoot = (
  fileSystem: FileSystem.FileSystem,
  rootPath: string,
): Effect.Effect<string, MemoryVaultMcpFailure> =>
  fileSystem.realPath(rootPath).pipe(
    Effect.mapError(() =>
      mcpFailure("vault_missing", "The Memory Vault directory does not exist on disk."),
    ),
    Effect.flatMap((realRoot) =>
      fileSystem.stat(realRoot).pipe(
        Effect.mapError(() =>
          mcpFailure("vault_missing", "The Memory Vault directory could not be inspected."),
        ),
        Effect.flatMap((info) =>
          info.type === "Directory"
            ? Effect.succeed(realRoot)
            : Effect.fail(mcpFailure("vault_missing", "The Memory Vault root is not a directory.")),
        ),
      ),
    ),
  );

/**
 * Enumerate safe regular files inside a vault, enforcing symlink containment and case-insensitive
 * `.git/` / secret-path exclusion uniformly across list, search, and validation.
 */
const walkSafeVaultFiles = Effect.fn("j5.vaults.walkSafeVaultFiles")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly realRoot: string;
  readonly maxFiles: number;
}): Effect.fn.Return<
  {
    readonly files: ReadonlyArray<{
      readonly relativePath: string;
      readonly realPath: string;
      readonly byteLength: number;
      readonly modifiedAt: string | null;
      readonly mtimeMs: number;
    }>;
    readonly truncated: boolean;
  },
  MemoryVaultMcpFailure
> {
  const names = yield* input.fileSystem
    .readDirectory(input.realRoot, { recursive: true })
    .pipe(
      Effect.mapError(() =>
        mcpFailure("operation_failed", "The Memory Vault directory could not be enumerated."),
      ),
    );
  const normalizedCandidates: Array<string> = [];
  for (const rawName of names) {
    const normalized = rawName.replaceAll("\\", "/");
    if (isForbiddenVaultRelativePath(normalized)) continue;
    normalizedCandidates.push(normalized);
  }
  normalizedCandidates.sort((a, b) => a.localeCompare(b));

  const truncated = normalizedCandidates.length > input.maxFiles * 2;
  const bounded = normalizedCandidates.slice(0, input.maxFiles * 2);

  const inspected = yield* Effect.forEach(
    bounded,
    (relativePath) =>
      Effect.gen(function* () {
        const full = input.path.join(input.realRoot, relativePath);
        const real = yield* Effect.result(input.fileSystem.realPath(full));
        if (Result.isFailure(real) || !isPathWithin(input.path, input.realRoot, real.success)) {
          return null;
        }
        // Re-check resolved link target relative path so a symlink cannot alias a forbidden file.
        const resolvedRel = input.path.relative(input.realRoot, real.success).replaceAll("\\", "/");
        if (isForbiddenVaultRelativePath(resolvedRel)) return null;

        const stat = yield* Effect.result(input.fileSystem.stat(real.success));
        if (Result.isFailure(stat) || stat.success.type !== "File") return null;
        const mtimeDate = Option.getOrUndefined(stat.success.mtime);
        return {
          relativePath,
          realPath: real.success,
          byteLength: Number(stat.success.size),
          modifiedAt: mtimeDate ? mtimeDate.toISOString() : null,
          mtimeMs: mtimeDate ? mtimeDate.getTime() : 0,
        };
      }),
    { concurrency: 16 },
  );

  const valid = inspected.filter((entry) => entry !== null);
  const overCap = truncated || valid.length > input.maxFiles;
  return {
    files: valid.slice(0, input.maxFiles),
    truncated: overCap,
  };
});

export const listVaultFiles = Effect.fn("j5.vaults.listVaultFiles")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly rootPath: string;
  readonly prefix?: string | undefined;
  readonly glob?: string | undefined;
}): Effect.fn.Return<
  {
    readonly files: ReadonlyArray<MemoryVaultMcpFileEntry>;
    readonly truncated: boolean;
    readonly warning?: string;
  },
  MemoryVaultMcpFailure
> {
  const realRoot = yield* resolveVaultRealRoot(input.fileSystem, input.rootPath);
  let prefixNorm: string | undefined;
  if (input.prefix !== undefined && input.prefix.trim().length > 0) {
    const safe = normalizeSafeRelativePath(input.path, input.prefix);
    if (safe === null || isForbiddenVaultRelativePath(safe)) {
      return yield* mcpFailure(
        "invalid_path",
        "Prefix must stay inside the vault and cannot target restricted paths.",
      );
    }
    prefixNorm = safe;
  }
  const globRe = input.glob ? globToRegExp(input.glob) : null;
  const walked = yield* walkSafeVaultFiles({
    fileSystem: input.fileSystem,
    path: input.path,
    realRoot,
    maxFiles: MEMORY_VAULT_MAX_FILES,
  });
  const filtered = walked.files
    .filter((entry) => {
      if (prefixNorm !== undefined) {
        if (entry.relativePath !== prefixNorm && !entry.relativePath.startsWith(`${prefixNorm}/`)) {
          return false;
        }
      }
      if (globRe !== null) {
        const base = entry.relativePath.split("/").at(-1) ?? entry.relativePath;
        if (!globRe.test(entry.relativePath) && !globRe.test(base)) return false;
      }
      return true;
    })
    .map((entry): MemoryVaultMcpFileEntry => ({
      path: entry.relativePath,
      byteLength: entry.byteLength,
      modifiedAt: entry.modifiedAt,
    }));

  return {
    files: filtered,
    truncated: walked.truncated,
    ...(walked.truncated
      ? {
          warning: `Vault traversal hit the ${MEMORY_VAULT_MAX_FILES}-file cap; narrow with prefix or glob.`,
        }
      : {}),
  };
});

export const readVaultFile = Effect.fn("j5.vaults.readVaultFile")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly vaultId: string;
  readonly rootPath: string;
  readonly relativePath: string;
  readonly startLine?: number | undefined;
  readonly maxLines?: number | undefined;
}): Effect.fn.Return<MemoryVaultMcpReadResult, MemoryVaultMcpFailure> {
  const realRoot = yield* resolveVaultRealRoot(input.fileSystem, input.rootPath);
  const safeRel = normalizeSafeRelativePath(input.path, input.relativePath);
  if (safeRel === null || isForbiddenVaultRelativePath(safeRel)) {
    return yield* mcpFailure(
      "invalid_path",
      "Path must stay within the Memory Vault and cannot target restricted paths.",
    );
  }
  const requested = input.path.resolve(realRoot, safeRel);
  if (!isPathWithin(input.path, realRoot, requested)) {
    return yield* mcpFailure("invalid_path", "Path cannot leave the Memory Vault.");
  }
  const realTarget = yield* input.fileSystem
    .realPath(requested)
    .pipe(Effect.mapError(() => mcpFailure("not_found", `File '${safeRel}' was not found.`)));
  if (!isPathWithin(input.path, realRoot, realTarget)) {
    return yield* mcpFailure("invalid_path", "Symlinks cannot leave the Memory Vault.");
  }
  const resolvedRel = input.path.relative(realRoot, realTarget).replaceAll("\\", "/");
  if (isForbiddenVaultRelativePath(resolvedRel)) {
    return yield* mcpFailure("invalid_path", "Symlink resolves to a restricted path.");
  }
  const info = yield* input.fileSystem
    .stat(realTarget)
    .pipe(Effect.mapError(() => mcpFailure("operation_failed", `Could not inspect '${safeRel}'.`)));
  if (info.type !== "File") {
    return yield* mcpFailure("invalid_path", `'${safeRel}' is not a regular file.`);
  }
  if (Number(info.size) > MEMORY_VAULT_MAX_NOTE_BYTES) {
    return yield* mcpFailure(
      "too_large",
      `File '${safeRel}' exceeds the ${MEMORY_VAULT_MAX_NOTE_BYTES / (1024 * 1024)} MB note size limit.`,
    );
  }
  const bytes = yield* input.fileSystem
    .readFile(realTarget)
    .pipe(Effect.mapError(() => mcpFailure("operation_failed", `Could not read '${safeRel}'.`)));
  if (looksBinary(bytes)) {
    return yield* mcpFailure(
      "binary_file",
      `File '${safeRel}' appears to be binary and cannot be read as UTF-8 text.`,
    );
  }

  const fullText = new TextDecoder().decode(bytes);
  const digest = sha256Hex(fullText);
  const lines = fullText.split("\n");
  const totalLines = lines.length;
  const startIdx = Math.min(Math.max((input.startLine ?? 1) - 1, 0), totalLines);
  const lineLimit = input.maxLines ?? totalLines;
  const slice = lines.slice(startIdx, startIdx + lineLimit);

  let outLines: Array<string> = [];
  let byteCount = 0;
  let truncated = startIdx + slice.length < totalLines;
  const encoder = new TextEncoder();
  for (const line of slice) {
    const nextBytes = encoder.encode(outLines.length === 0 ? line : `\n${line}`).byteLength;
    if (byteCount + nextBytes > MEMORY_VAULT_MCP_MAX_BYTES) {
      truncated = true;
      break;
    }
    outLines.push(line);
    byteCount += nextBytes;
  }

  const content = outLines.join("\n");
  const endLine = outLines.length === 0 ? startIdx : startIdx + outLines.length;
  return {
    vaultId: input.vaultId,
    path: safeRel,
    digest,
    byteLength: bytes.byteLength,
    totalLines,
    startLine: startIdx + 1,
    endLine,
    truncated,
    content,
  };
});

export const searchVaultFiles = Effect.fn("j5.vaults.searchVaultFiles")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly cache: VaultSearchCache;
  readonly vaults: ReadonlyArray<{
    readonly vaultId: string;
    readonly name: string;
    readonly rootPath: string;
    readonly preset: MemoryVaultPreset;
  }>;
  readonly query: string;
  readonly mode: MemoryVaultSearchMode;
  readonly limit: number;
}): Effect.fn.Return<
  {
    readonly hits: ReadonlyArray<MemoryVaultMcpSearchHit>;
    readonly truncated: boolean;
    readonly warnings: ReadonlyArray<string>;
  },
  MemoryVaultMcpFailure
> {
  const phrase = input.query.trim().toLowerCase();
  const rawTokens = [...input.query.matchAll(TOKEN_RE)].map((m) => m[0].toLowerCase());
  const terms = [...new Set(rawTokens.filter((token) => token.length > 1))];
  const identifiers = [...input.query.matchAll(IDENTIFIER_RE)].map((m) => m[0].toLowerCase());

  const warnings: Array<string> = [];
  let truncated = false;
  const allHits: Array<MemoryVaultMcpSearchHit> = [];

  for (const vault of input.vaults) {
    const realRootResult = yield* Effect.result(
      resolveVaultRealRoot(input.fileSystem, vault.rootPath),
    );
    if (Result.isFailure(realRootResult)) {
      warnings.push(`Vault '${vault.name}' is unavailable on disk.`);
      continue;
    }
    const realRoot = realRootResult.success;
    const walked = yield* walkSafeVaultFiles({
      fileSystem: input.fileSystem,
      path: input.path,
      realRoot,
      maxFiles: MEMORY_VAULT_MAX_FILES,
    });
    if (walked.truncated) {
      truncated = true;
      warnings.push(
        `Search on '${vault.name}' hit the ${MEMORY_VAULT_MAX_FILES}-file traversal cap; some files were skipped.`,
      );
    }

    const mdFiles = walked.files.filter((file) => {
      if (!file.relativePath.toLowerCase().endsWith(".md")) return false;
      if (file.byteLength > MEMORY_VAULT_MAX_NOTE_BYTES) return false;
      const parts = file.relativePath.split("/");
      if (parts.some((p) => SEARCH_SKIP_PARTS_COMMON.has(p))) return false;
      if (vault.preset === "para") {
        if (parts.some((p) => SEARCH_SKIP_PARTS_PARA.has(p))) return false;
        if (parts.length > 1 && parts[0] === "06_Metadata" && parts[1] !== "Context") {
          return false;
        }
      }
      return true;
    });

    const scored = yield* Effect.forEach(
      mdFiles,
      (file) =>
        Effect.gen(function* () {
          const cacheKey = `${vault.vaultId}\0${file.relativePath}`;
          const existing = input.cache.entries.get(cacheKey);
          let meta: CachedNoteMeta;
          if (
            existing !== undefined &&
            existing.mtimeMs === file.mtimeMs &&
            existing.byteLength === file.byteLength
          ) {
            meta = existing;
          } else {
            const bytes = yield* Effect.result(input.fileSystem.readFile(file.realPath));
            if (Result.isFailure(bytes) || looksBinary(bytes.success)) return null;
            const text = new TextDecoder().decode(bytes.success);
            meta = {
              mtimeMs: file.mtimeMs,
              byteLength: file.byteLength,
              text,
              digest: sha256Hex(text),
              frontmatter: parseVaultFrontmatter(text),
            };
            input.cache.entries.set(cacheKey, meta);
          }

          const fields = meta.frontmatter?.fields ?? {};
          const title = noteTitle(file.relativePath, meta.text, fields);
          const titleL = title.toLowerCase();
          const pathL = file.relativePath.toLowerCase();
          const metaL = Object.values(fields).join(" ").toLowerCase();
          const bodyL = meta.text.toLowerCase();

          let score = 0;
          if (phrase) {
            if (titleL.includes(phrase)) score += 100;
            if (pathL.includes(phrase)) score += 70;
            if (metaL.includes(phrase)) score += 35;
            if (bodyL.includes(phrase)) score += 20;
          }
          for (const term of terms) {
            if (titleL.includes(term)) score += 24;
            if (pathL.includes(term)) score += 14;
            if (metaL.includes(term)) score += 10;
            let count = 0;
            let pos = 0;
            while (count < 5) {
              const idx = bodyL.indexOf(term, pos);
              if (idx < 0) break;
              count += 1;
              pos = idx + term.length;
            }
            score += count * 2;
          }
          for (const id of identifiers) {
            if (bodyL.includes(id)) score += 80;
          }

          if (score <= 0) return null;

          if (vault.preset === "para") {
            const noteType = fields.type;
            if (
              noteType === "prepared-prompt" &&
              terms.some((term) => PREPARATION_TERMS.has(term))
            ) {
              score += 45;
            }
            const parts = new Set(file.relativePath.split("/"));
            const fileName = file.relativePath.split("/").at(-1) ?? "";
            if (input.mode === "resume" && parts.has("01_Projects")) {
              score += fileName === "README.md" ? 25 : 15;
            } else if (input.mode === "resume" && parts.has("02_Areas")) {
              score += 20;
            }
            if (input.mode === "relationship" && parts.has("03_Resources")) {
              score += 8;
            }
            if (input.mode === "current" && parts.has("Daily")) {
              score += 15;
            }
            if (file.relativePath.includes("Source Material")) {
              score -= 8;
            }
          }

          if (score <= 0) return null;

          return {
            vaultId: vault.vaultId,
            vaultName: vault.name,
            relativePath: file.relativePath,
            digest: meta.digest,
            title,
            type: fields.type ?? null,
            status: fields.status ?? null,
            // Keep verification date strictly separate from filesystem modification time (AC18).
            lastVerified: fields.last_verified ?? null,
            modifiedAt: file.modifiedAt,
            score,
            snippet: buildSnippet(meta.text, phrase, terms),
          } satisfies MemoryVaultMcpSearchHit;
        }),
      { concurrency: 16 },
    );

    for (const hit of scored) {
      if (hit !== null) allHits.push(hit);
    }
  }

  allHits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? "");
  });

  const capped: Array<MemoryVaultMcpSearchHit> = [];
  const encoder = new TextEncoder();
  let totalBytes = 0;
  for (const hit of allHits.slice(0, input.limit)) {
    const hitBytes = encoder.encode(encodeSearchHitJson(hit)).byteLength;
    if (totalBytes + hitBytes > MEMORY_VAULT_MCP_MAX_BYTES) {
      truncated = true;
      warnings.push("Search results truncated to stay within the MCP output byte budget.");
      break;
    }
    capped.push(hit);
    totalBytes += hitBytes;
  }

  return { hits: capped, truncated, warnings };
});

export const mutateVaultFile = Effect.fn("j5.vaults.mutateVaultFile")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly vaultId: string;
  readonly rootPath: string;
  readonly preset: MemoryVaultPreset;
  readonly op: "write" | "move" | "delete";
  readonly relativePath: string;
  readonly content?: string | undefined;
  readonly destination?: string | undefined;
  readonly expectedDigest: string | null;
}): Effect.fn.Return<MemoryVaultMcpWriteResult, MemoryVaultMcpFailure> {
  const realRoot = yield* resolveVaultRealRoot(input.fileSystem, input.rootPath);
  const safeRel = normalizeSafeRelativePath(input.path, input.relativePath);
  if (safeRel === null || isForbiddenVaultRelativePath(safeRel)) {
    return yield* mcpFailure(
      "invalid_path",
      "Path must stay within the Memory Vault and cannot target restricted paths.",
    );
  }
  const targetPath = input.path.resolve(realRoot, safeRel);
  if (!isPathWithin(input.path, realRoot, targetPath)) {
    return yield* mcpFailure("invalid_path", "Path cannot leave the Memory Vault.");
  }

  const exists = yield* input.fileSystem
    .exists(targetPath)
    .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not inspect target path.")));

  let existingText: string | null = null;
  let existingDigest: string | null = null;
  if (exists) {
    const realExisting = yield* input.fileSystem
      .realPath(targetPath)
      .pipe(
        Effect.mapError(() => mcpFailure("operation_failed", "Could not resolve target path.")),
      );
    if (!isPathWithin(input.path, realRoot, realExisting)) {
      return yield* mcpFailure("invalid_path", "Symlinks cannot leave the Memory Vault.");
    }
    const resolvedRel = input.path.relative(realRoot, realExisting).replaceAll("\\", "/");
    if (isForbiddenVaultRelativePath(resolvedRel)) {
      return yield* mcpFailure("invalid_path", "Target resolves to a restricted path.");
    }
    const stat = yield* input.fileSystem
      .stat(realExisting)
      .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not stat target path.")));
    if (stat.type !== "File") {
      return yield* mcpFailure("invalid_path", `'${safeRel}' is not a regular file.`);
    }
    if (realExisting !== targetPath && input.op !== "write") {
      return yield* mcpFailure("invalid_path", "Symlinks cannot be moved or deleted.");
    }
    const bytes = yield* input.fileSystem
      .readFile(realExisting)
      .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not read existing file.")));
    if (looksBinary(bytes)) {
      return yield* mcpFailure(
        "binary_file",
        `File '${safeRel}' is binary and cannot be mutated via text tools.`,
      );
    }
    existingText = new TextDecoder().decode(bytes);
    existingDigest = sha256Hex(existingText);
  }

  const assertMutableExisting = () => {
    if (existingText !== null && isImmutableFrontmatter(existingText)) {
      return Effect.fail(
        mcpFailure(
          "immutable_note",
          `Note '${safeRel}' is marked immutable: true and cannot be modified or deleted.`,
        ),
      );
    }
    if (existingText !== null && input.preset === "para" && isParaImmutableCapturePath(safeRel)) {
      return Effect.fail(
        mcpFailure(
          "immutable_note",
          `Capture '${safeRel}' under 03_Resources/Source Material/ is immutable; create a new timestamped capture instead.`,
        ),
      );
    }
    return Effect.void;
  };

  if (input.op === "write") {
    if (input.content === undefined) {
      return yield* mcpFailure("invalid_request", "content is required when op is 'write'.");
    }
    const byteLength = new TextEncoder().encode(input.content).byteLength;
    if (byteLength > MEMORY_VAULT_MAX_NOTE_BYTES) {
      return yield* mcpFailure(
        "too_large",
        `Content exceeds the ${MEMORY_VAULT_MAX_NOTE_BYTES / (1024 * 1024)} MB note size limit.`,
      );
    }
    if (exists) {
      if (input.expectedDigest === null) {
        return yield* mcpFailure(
          "already_exists",
          `File '${safeRel}' already exists. Pass expectedDigest from j5_vault_read to update it.`,
        );
      }
      if (input.expectedDigest !== existingDigest) {
        return yield* mcpFailure(
          "stale_digest",
          `File '${safeRel}' changed since you read it. Call j5_vault_read again and reapply your edit.`,
        );
      }
      yield* assertMutableExisting();
    } else if (input.expectedDigest !== null) {
      return yield* mcpFailure(
        "not_found",
        `File '${safeRel}' does not exist. Pass expectedDigest: null to create a new file.`,
      );
    }

    const parent = input.path.dirname(targetPath);
    yield* resolveNearestExistingAncestor({
      fileSystem: input.fileSystem,
      path: input.path,
      candidate: parent,
      boundary: realRoot,
      onOutsideBoundary: () =>
        mcpFailure("invalid_path", "Symlinks cannot leave the Memory Vault."),
      onIoError: () => mcpFailure("operation_failed", "Could not inspect parent directory."),
    });
    yield* input.fileSystem
      .makeDirectory(parent, { recursive: true })
      .pipe(
        Effect.mapError(() => mcpFailure("operation_failed", "Could not create parent directory.")),
      );
    const realParent = yield* input.fileSystem
      .realPath(parent)
      .pipe(
        Effect.mapError(() =>
          mcpFailure("operation_failed", "Could not resolve parent directory."),
        ),
      );
    if (!isPathWithin(input.path, realRoot, realParent)) {
      return yield* mcpFailure("invalid_path", "Parent directory links outside the Memory Vault.");
    }

    yield* writeFileStringAtomically({
      filePath: targetPath,
      contents: input.content,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, input.fileSystem),
      Effect.provideService(Path.Path, input.path),
      Effect.mapError(() => mcpFailure("operation_failed", `Could not write '${safeRel}'.`)),
    );
    return {
      vaultId: input.vaultId,
      op: "write",
      path: safeRel,
      digest: sha256Hex(input.content),
    };
  }

  if (!exists || existingDigest === null) {
    return yield* mcpFailure("not_found", `File '${safeRel}' does not exist.`);
  }
  if (input.expectedDigest === null || input.expectedDigest !== existingDigest) {
    return yield* mcpFailure(
      "stale_digest",
      `File '${safeRel}' changed since you read it. Call j5_vault_read again before ${input.op}.`,
    );
  }
  yield* assertMutableExisting();

  if (input.op === "delete") {
    yield* input.fileSystem
      .remove(targetPath)
      .pipe(
        Effect.mapError(() => mcpFailure("operation_failed", `Could not delete '${safeRel}'.`)),
      );
    return {
      vaultId: input.vaultId,
      op: "delete",
      path: safeRel,
      digest: null,
    };
  }

  // op === "move"
  if (input.destination === undefined) {
    return yield* mcpFailure("invalid_request", "destination is required when op is 'move'.");
  }
  const safeDest = normalizeSafeRelativePath(input.path, input.destination);
  if (safeDest === null || isForbiddenVaultRelativePath(safeDest)) {
    return yield* mcpFailure(
      "invalid_path",
      "Destination must stay within the Memory Vault and cannot target restricted paths.",
    );
  }
  if (safeDest === safeRel) {
    return yield* mcpFailure("invalid_request", "Move destination must differ from source path.");
  }
  const destPath = input.path.resolve(realRoot, safeDest);
  if (!isPathWithin(input.path, realRoot, destPath)) {
    return yield* mcpFailure("invalid_path", "Destination cannot leave the Memory Vault.");
  }
  const destExists = yield* input.fileSystem
    .exists(destPath)
    .pipe(Effect.mapError(() => mcpFailure("operation_failed", "Could not inspect destination.")));
  if (destExists) {
    return yield* mcpFailure(
      "destination_exists",
      `Destination '${safeDest}' already exists; move refuses to overwrite an occupied path.`,
    );
  }
  const destParent = input.path.dirname(destPath);
  yield* resolveNearestExistingAncestor({
    fileSystem: input.fileSystem,
    path: input.path,
    candidate: destParent,
    boundary: realRoot,
    onOutsideBoundary: () =>
      mcpFailure("invalid_path", "Destination parent links outside the Memory Vault."),
    onIoError: () => mcpFailure("operation_failed", "Could not inspect destination parent."),
  });
  yield* input.fileSystem
    .makeDirectory(destParent, { recursive: true })
    .pipe(
      Effect.mapError(() =>
        mcpFailure("operation_failed", "Could not create destination directory."),
      ),
    );
  const realDestParent = yield* input.fileSystem
    .realPath(destParent)
    .pipe(
      Effect.mapError(() =>
        mcpFailure("operation_failed", "Could not resolve destination parent."),
      ),
    );
  if (!isPathWithin(input.path, realRoot, realDestParent)) {
    return yield* mcpFailure("invalid_path", "Destination parent links outside the Memory Vault.");
  }
  yield* input.fileSystem
    .rename(targetPath, destPath)
    .pipe(
      Effect.mapError(() =>
        mcpFailure("operation_failed", `Could not move '${safeRel}' to '${safeDest}'.`),
      ),
    );

  return {
    vaultId: input.vaultId,
    op: "move",
    path: safeRel,
    destination: safeDest,
    digest: existingDigest,
  };
});

export const readVaultGitStatus = (rootPath: string): Effect.Effect<MemoryVaultGitStatus> =>
  Effect.tryPromise({
    try: async () => {
      const [{ stdout: statusOut }, { stdout: branchOut }] = await Promise.all([
        execFileAsync("git", ["status", "--porcelain"], { cwd: rootPath, timeout: 5_000 }),
        execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
          cwd: rootPath,
          timeout: 5_000,
        }).catch(() => ({ stdout: "" })),
      ]);
      const lines = statusOut
        .split("\n")
        .map((line) => line.trimEnd())
        .filter((line) => line.length > 0);
      const branch = branchOut.trim() || null;
      return {
        available: true,
        uncommittedCount: lines.length,
        branch,
      } satisfies MemoryVaultGitStatus;
    },
    catch: () => undefined,
  }).pipe(
    Effect.orElseSucceed((): MemoryVaultGitStatus => ({
      available: false,
      uncommittedCount: null,
      branch: null,
    })),
  );

export const validateVaultDirectory = Effect.fn("j5.vaults.validateVaultDirectory")(
  function* (input: {
    readonly fileSystem: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly rootPath: string;
    readonly preset: MemoryVaultPreset;
    readonly nowIso: string;
  }): Effect.fn.Return<MemoryVaultDoctorReport, MemoryVaultMcpFailure> {
    const realRoot = yield* resolveVaultRealRoot(input.fileSystem, input.rootPath);
    const errors: Array<MemoryVaultDoctorIssue> = [];
    const warnings: Array<MemoryVaultDoctorIssue> = [];
    const err = (check: string, file: string, message: string) =>
      errors.push({ check, file, message });
    const warn = (check: string, file: string, message: string) =>
      warnings.push({ check, file, message });

    // 1. Structure (PARA preset)
    if (input.preset === "para") {
      for (const root of PARA_ROOTS) {
        const present = yield* input.fileSystem
          .exists(input.path.join(realRoot, root))
          .pipe(Effect.orElseSucceed(() => false));
        if (!present) err("structure", root, "required PARA root is missing");
      }
      const topEntries = yield* input.fileSystem
        .readDirectory(realRoot)
        .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
      for (const entry of topEntries) {
        if (!PARA_ALLOWED_TOP_LEVEL.has(entry)) {
          err(
            "structure",
            entry,
            "unexpected top-level entry: adding a top-level folder requires an explicit architecture decision (AGENTS.md)",
          );
        }
      }
      for (const parent of ["01_Projects", "02_Areas"]) {
        const dir = input.path.join(realRoot, parent);
        const dirExists = yield* input.fileSystem
          .exists(dir)
          .pipe(Effect.orElseSucceed(() => false));
        if (!dirExists) continue;
        const children = yield* input.fileSystem
          .readDirectory(dir)
          .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
        for (const child of children) {
          const full = input.path.join(dir, child);
          const stat = yield* Effect.result(input.fileSystem.stat(full));
          if (Result.isFailure(stat) || stat.success.type !== "Directory") continue;
          const readmeExists = yield* input.fileSystem
            .exists(input.path.join(full, "README.md"))
            .pipe(Effect.orElseSucceed(() => false));
          if (!readmeExists) {
            err("structure", `${parent}/${child}`, "folder has no README.md control page");
          }
        }
      }
      const hasLicense = yield* input.fileSystem
        .exists(input.path.join(realRoot, "LICENSE"))
        .pipe(Effect.orElseSucceed(() => false));
      if (!hasLicense) {
        err("structure", "LICENSE", "Claudesidian MIT license must be preserved");
      }
    }

    // Walk safe files for frontmatter, link, and naming checks.
    const walked = yield* walkSafeVaultFiles({
      fileSystem: input.fileSystem,
      path: input.path,
      realRoot,
      maxFiles: MEMORY_VAULT_MAX_FILES,
    });
    if (walked.truncated) {
      warn(
        "limits",
        ".",
        `Vault validation hit the ${MEMORY_VAULT_MAX_FILES}-file cap; some files were skipped.`,
      );
    }

    const mdFiles = walked.files.filter((file) => file.relativePath.toLowerCase().endsWith(".md"));
    const byBasename = new Map<string, number>();
    const byPath = new Set<string>();
    const nonMd = new Set<string>();
    for (const file of walked.files) {
      if (file.relativePath.toLowerCase().endsWith(".md")) {
        const base = (file.relativePath.split("/").at(-1) ?? file.relativePath)
          .slice(0, -3)
          .toLowerCase();
        byBasename.set(base, (byBasename.get(base) ?? 0) + 1);
        byPath.add(file.relativePath.slice(0, -3).toLowerCase());
      } else {
        const base = (file.relativePath.split("/").at(-1) ?? file.relativePath).toLowerCase();
        nonMd.add(base);
      }
    }

    // 2. Frontmatter & 3. Links (universal YAML syntax + broken links; PARA adds type-keyed required fields)
    const contentByRel = new Map<string, string>();
    for (const file of mdFiles) {
      if (file.byteLength > MEMORY_VAULT_MAX_NOTE_BYTES) continue;
      const bytes = yield* Effect.result(input.fileSystem.readFile(file.realPath));
      if (Result.isFailure(bytes) || looksBinary(bytes.success)) continue;
      const text = new TextDecoder().decode(bytes.success);
      contentByRel.set(file.relativePath, text);

      const fm = parseVaultFrontmatter(text);
      if (fm?.malformed) {
        err("frontmatter", file.relativePath, "frontmatter is not valid simple key/value YAML");
      }

      if (file.relativePath.startsWith("06_Metadata/Templates/")) continue;
      const stripped = stripCodeBlocks(text);

      for (const match of stripped.matchAll(/(!?)\[\[([^\]]+)\]\]/g)) {
        let target = match[2]!.split("|")[0]!.trim();
        if (target.includes("{{") || target.startsWith("#")) continue;
        target = target.split("#")[0]!.trim();
        if (!target) continue;
        const normalized = target.replace(/^\//, "").toLowerCase();
        const asPath = normalized.endsWith(".md") ? normalized.slice(0, -3) : normalized;
        const basename = asPath.split("/").pop() ?? asPath;
        const resolves =
          byPath.has(asPath) ||
          byBasename.has(basename) ||
          nonMd.has(normalized.split("/").pop() ?? normalized);
        if (!resolves) {
          err("links", file.relativePath, `unresolved WikiLink [[${match[2]}]]`);
        }
      }

      for (const match of stripped.matchAll(/\]\(([^)\s]+)\)/g)) {
        const raw = match[1]!;
        if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("#")) continue;
        const clean = decodeUriComponentSafe(raw.split("#")[0]!);
        if (!clean) continue;
        const resolved = input.path.resolve(input.path.dirname(file.realPath), clean);
        const inside = isPathWithin(input.path, realRoot, resolved);
        const targetExists =
          inside &&
          (yield* input.fileSystem.exists(resolved).pipe(Effect.orElseSucceed(() => false)));
        if (!targetExists) {
          err("links", file.relativePath, `broken relative link (${raw})`);
        }
      }
    }

    if (input.preset === "para") {
      for (const spec of PARA_FRONTMATTER_SPECS) {
        const prefix = `${spec.dir}/`;
        for (const file of mdFiles) {
          if (!file.relativePath.startsWith(prefix)) continue;
          const parts = file.relativePath.split("/");
          if (spec.pathSegment && !parts.includes(spec.pathSegment)) continue;
          const base = parts.at(-1) ?? "";
          if (base === "README.md") {
            if (!spec.onlyReadme) continue;
            if (file.relativePath === `${spec.dir}/README.md`) continue;
          } else if (spec.onlyReadme) {
            continue;
          }
          const text = contentByRel.get(file.relativePath);
          if (text === undefined) continue;
          const fm = parseVaultFrontmatter(text);
          if (fm === null) {
            err("frontmatter", file.relativePath, "missing YAML frontmatter");
            continue;
          }
          if (fm.malformed) continue;
          const noteType = (fm.fields.type ?? "").trim();
          if (!noteType) {
            err("frontmatter", file.relativePath, "frontmatter has no `type` field");
            continue;
          }
          if (noteType !== spec.expectType) {
            warn(
              "frontmatter",
              file.relativePath,
              `type is \`${noteType}\`, expected \`${spec.expectType}\` for ${spec.dir}`,
            );
          }
          const required = PARA_REQUIRED_FIELDS[noteType];
          if (!required) {
            warn("frontmatter", file.relativePath, `unknown note type \`${noteType}\``);
            continue;
          }
          for (const field of required) {
            if (!(field in fm.fields) || fm.fields[field] === "") {
              err(
                "frontmatter",
                file.relativePath,
                `missing required field \`${field}\` for type \`${noteType}\``,
              );
            }
          }
        }
      }

      // 5. Naming conventions (PARA preset)
      for (const file of mdFiles) {
        const base = file.relativePath.split("/").at(-1) ?? "";
        if (file.relativePath.startsWith("00_Inbox/Daily/")) {
          if (!/^\d{4}-\d{2}-\d{2}\.md$/.test(base)) {
            err("naming", file.relativePath, "daily notes must be named YYYY-MM-DD.md");
          }
        } else if (file.relativePath.startsWith("03_Resources/Source Material/")) {
          if (base !== "README.md" && !/^\d{4}-\d{2}-\d{2}T\d{6}Z - .+ - .+\.md$/.test(base)) {
            warn(
              "naming",
              file.relativePath,
              'source captures should be named "YYYY-MM-DDTHHMMSSZ - source - identifier.md"',
            );
          }
        }
      }
    }

    // 4. Git hygiene (universal secret-filename check + PARA untracked raw captures/state with README.md exemption)
    // Flags forbidden filenames without reading their contents (AC16).
    const trackedResult = yield* Effect.tryPromise({
      try: async () => {
        const { stdout } = await execFileAsync("git", ["ls-files"], {
          cwd: realRoot,
          timeout: 5_000,
        });
        return stdout
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
      },
      catch: () => undefined,
    }).pipe(Effect.result);

    if (Result.isFailure(trackedResult)) {
      warn("git", ".", "git ls-files unavailable; skipping tracked-file hygiene checks");
    } else {
      for (const file of trackedResult.success) {
        const base = file.split("/").at(-1) ?? file;
        if (isForbiddenVaultRelativePath(file)) {
          warn(
            "git",
            file,
            "tracked filename looks sensitive or restricted; verify before keeping it in Git",
          );
        }
        if (input.preset === "para") {
          if (file.startsWith("03_Resources/Source Material/") && base !== "README.md") {
            err("git", file, "raw source captures must not be tracked by Git");
          }
          if (file.startsWith("06_Metadata/State/") && base !== "README.md") {
            err("git", file, "machine state must not be tracked by Git");
          }
        }
      }
    }

    return {
      ok: errors.length === 0,
      ranAt: input.nowIso,
      errors,
      warnings,
    };
  },
);
