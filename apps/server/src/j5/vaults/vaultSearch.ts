import {
  MEMORY_VAULT_MAX_FILES,
  MEMORY_VAULT_MAX_NOTE_BYTES,
  MEMORY_VAULT_MCP_MAX_BYTES,
  MemoryVaultMcpSearchHit,
  MemoryVaultMcpSearchResult,
  type MemoryVaultMcpFailure,
  type MemoryVaultPreset,
  type MemoryVaultSearchMode,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { looksBinary, sha256Hex } from "../persistence/pathJail.ts";
import {
  assertRegisteredVaultRoot,
  getCachedVaultNote,
  parseVaultFrontmatter,
  putCachedVaultNote,
  walkSafeVaultFiles,
  type CachedNoteMeta,
  type VaultSearchCache,
} from "./vaultFs.ts";

const SEARCH_SKIP_PARTS_COMMON = new Set([".git", ".obsidian", ".ssh", "node_modules"]);
const SEARCH_SKIP_METADATA_SUBDIRS = new Set(["Templates", "State"]);
const PREPARATION_TERMS = new Set(["prompt", "prepared", "handoff", "pair", "session"]);
const MAX_SEARCH_READ_BYTES_PER_CALL = 64 * 1024 * 1024;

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
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= 240) return collapsed;
  const lower = collapsed.toLowerCase();
  let matchIdx = phrase ? lower.indexOf(phrase) : -1;
  if (matchIdx < 0) {
    for (const term of terms) {
      const idx = lower.indexOf(term);
      if (idx >= 0) {
        matchIdx = idx;
        break;
      }
    }
  }
  const start = Math.max(0, (matchIdx >= 0 ? matchIdx : 0) - 80);
  const end = Math.min(collapsed.length, start + 240);
  return `${start > 0 ? "..." : ""}${collapsed.slice(start, end)}${end < collapsed.length ? "..." : ""}`;
}

export interface SearchableVaultTarget {
  readonly vaultId: string;
  readonly name: string;
  readonly rootPath: string;
  readonly preset: MemoryVaultPreset;
}

const encodeSearchHitJson = Schema.encodeSync(Schema.fromJsonString(MemoryVaultMcpSearchHit));
const encodeSearchResultJson = Schema.encodeSync(Schema.fromJsonString(MemoryVaultMcpSearchResult));

export const searchVaults = Effect.fn("j5.vaults.searchVaults")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly vaults: ReadonlyArray<SearchableVaultTarget>;
  readonly query: string;
  readonly mode: MemoryVaultSearchMode;
  readonly nowIso: string;
  readonly limit?: number | undefined;
  readonly cache: VaultSearchCache;
}): Effect.fn.Return<MemoryVaultMcpSearchResult, MemoryVaultMcpFailure> {
  const rawQuery = input.query.trim();
  const phrase = rawQuery.toLowerCase();
  const terms = phrase
    .split(/[^a-z0-9_-]+/)
    .filter((term) => term.length >= 2)
    .slice(0, 12);
  const identifiers = Array.from(rawQuery.matchAll(/\b[A-Z]{2,10}-\d+\b|#\d{2,}\b/g)).map((m) =>
    m[0]!.toLowerCase(),
  );

  const hits: Array<MemoryVaultMcpSearchHit> = [];
  const warnings: Array<string> = [];
  let truncated = false;
  let totalReadBytes = 0;

  for (const vault of input.vaults) {
    const realRootResult = yield* Effect.result(
      assertRegisteredVaultRoot(input.fileSystem, vault.rootPath),
    );
    if (Result.isFailure(realRootResult)) {
      warnings.push(`Vault '${vault.name}' is unavailable on disk.`);
      continue;
    }

    const walked = yield* walkSafeVaultFiles({
      path: input.path,
      registeredRoot: realRootResult.success,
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
        if (parts.includes("05_Attachments")) return false;
        if (
          parts[0] === "06_Metadata" &&
          parts.length > 1 &&
          SEARCH_SKIP_METADATA_SUBDIRS.has(parts[1]!)
        ) {
          return false;
        }
      }
      return true;
    });

    for (const file of mdFiles) {
      const cacheKey = `${vault.vaultId}\0${file.relativePath}`;
      let meta: CachedNoteMeta | null = getCachedVaultNote(
        input.cache,
        cacheKey,
        file.mtimeMs,
        file.byteLength,
      );
      if (meta === null) {
        if (totalReadBytes + file.byteLength > MAX_SEARCH_READ_BYTES_PER_CALL) {
          truncated = true;
          warnings.push(
            `Search on '${vault.name}' reached the per-call read byte cap; refine your query.`,
          );
          break;
        }
        const bytes = yield* Effect.result(input.fileSystem.readFile(file.realPath));
        if (Result.isFailure(bytes)) continue;
        totalReadBytes += bytes.success.byteLength;
        if (looksBinary(bytes.success)) continue;
        const text = new TextDecoder().decode(bytes.success);
        meta = {
          mtimeMs: file.mtimeMs,
          byteLength: file.byteLength,
          text,
          digest: sha256Hex(bytes.success),
          frontmatter: parseVaultFrontmatter(text),
        };
        putCachedVaultNote(input.cache, cacheKey, meta);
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
      if (score <= 0) continue;

      if (vault.preset === "para") {
        const noteType = fields.type;
        if (noteType === "prepared-prompt" && terms.some((term) => PREPARATION_TERMS.has(term))) {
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
        if (pathL.includes("source material")) {
          score -= 8;
        }
      }

      if (score <= 0) continue;

      hits.push({
        vaultId: vault.vaultId,
        vaultName: vault.name,
        relativePath: file.relativePath,
        digest: meta.digest,
        title,
        type: fields.type ?? null,
        status: fields.status ?? null,
        lastVerified: fields.last_verified ?? null,
        modifiedAt: file.modifiedAt,
        score,
        snippet: buildSnippet(meta.text, phrase, terms),
      });
    }
  }

  hits.sort((a, b) => b.score - a.score || a.relativePath.localeCompare(b.relativePath));
  const limit = Math.max(1, Math.min(input.limit ?? 15, 50));

  const MAX_SEARCH_WARNINGS = 10;
  const boundedWarnings =
    warnings.length > MAX_SEARCH_WARNINGS
      ? [
          ...warnings.slice(0, MAX_SEARCH_WARNINGS - 1),
          `${warnings.length - (MAX_SEARCH_WARNINGS - 1)} additional warnings omitted.`,
        ]
      : warnings;

  const encoder = new TextEncoder();
  const baseEnvelopeBytes = encoder.encode(
    encodeSearchResultJson({
      query: rawQuery,
      mode: input.mode,
      searchedAt: input.nowIso,
      hits: [],
      truncated: false,
      warnings: boundedWarnings,
    }),
  ).byteLength;

  const bounded: Array<MemoryVaultMcpSearchHit> = [];
  let runningBytes = baseEnvelopeBytes;
  for (const rawHit of hits) {
    if (bounded.length >= limit) {
      truncated = true;
      break;
    }
    let hit = rawHit;
    const commaBytes = bounded.length > 0 ? 1 : 0;
    let size = encoder.encode(encodeSearchHitJson(hit)).byteLength + commaBytes;
    if (runningBytes + size > MEMORY_VAULT_MCP_MAX_BYTES) {
      if (bounded.length === 0) {
        const available = MEMORY_VAULT_MCP_MAX_BYTES - runningBytes;
        hit = {
          ...rawHit,
          snippet: rawHit.snippet.slice(0, Math.max(0, Math.min(120, available))),
        };
        size = encoder.encode(encodeSearchHitJson(hit)).byteLength;
        if (runningBytes + size <= MEMORY_VAULT_MCP_MAX_BYTES) {
          bounded.push(hit);
          runningBytes += size;
        }
      }
      truncated = true;
      break;
    }
    bounded.push(hit);
    runningBytes += size;
  }

  return {
    query: rawQuery,
    mode: input.mode,
    searchedAt: input.nowIso,
    hits: bounded,
    truncated,
    warnings: boundedWarnings,
  };
});
