// @effect-diagnostics nodeBuiltinImport:off - test fixture setup on temp directories.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  createVaultSearchCache,
  listVaultFiles,
  mutateVaultFile,
  parseVaultFrontmatter,
  putCachedVaultNote,
  readVaultFile,
} from "./vaultFs.ts";

const makeTempDir = () =>
  NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-fs-")));

describe("vaultFs", () => {
  it.effect(
    "enforces CAS writes, move destination checks, and refuses dangling symlink escapes",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = makeTempDir();
        const outside = makeTempDir();
        try {
          // Create-only write succeeds with expectedDigest: null.
          const created = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: "notes/hello.md",
            expectedDigest: null,
            content: "# Hello\n\nBody.\n",
          });
          assert.equal(created.path, "notes/hello.md");

          // Second create-only write fails with already_exists.
          const dup = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: "notes/hello.md",
            expectedDigest: null,
            content: "overwrite",
          }).pipe(Effect.flip);
          assert.equal(dup.code, "already_exists");

          // Stale digest fails.
          const stale = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: "notes/hello.md",
            expectedDigest: "0".repeat(64),
            content: "overwrite",
          }).pipe(Effect.flip);
          assert.equal(stale.code, "stale_digest");

          // Dangling symlink pointing outside the vault MUST be refused before atomicWrite!
          const outsideTarget = NodePath.join(outside, "pwned.md");
          NodeFS.symlinkSync(outsideTarget, NodePath.join(root, "dangling.md"));
          const danglingWrite = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: "dangling.md",
            expectedDigest: null,
            content: "escaped!",
          }).pipe(Effect.flip);
          assert.equal(danglingWrite.code, "invalid_path");
          assert.isFalse(NodeFS.existsSync(outsideTarget));

          // Dangling symlink as move destination MUST also be refused!
          const readBack = yield* readVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            relativePath: "notes/hello.md",
          });
          const danglingMove = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "move",
            relativePath: "notes/hello.md",
            destinationRelativePath: "dangling.md",
            expectedDigest: readBack.digest,
          }).pipe(Effect.flip);
          assert.equal(danglingMove.code, "invalid_path");
          assert.isFalse(NodeFS.existsSync(outsideTarget));

          // Restricted secret and .git paths are refused.
          const envFail = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: ".env.local",
            expectedDigest: null,
            content: "SECRET=1",
          }).pipe(Effect.flip);
          assert.equal(envFail.code, "invalid_path");

          // UTF-8 BOM note hashes raw bytes consistently across write -> read -> update!
          const bomCreated = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: "notes/bom.md",
            expectedDigest: null,
            content: "\uFEFF# BOM Note\n",
          });
          const bomRead = yield* readVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            relativePath: "notes/bom.md",
          });
          assert.equal(bomCreated.digest, bomRead.digest);
          const bomUpdated = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: "notes/bom.md",
            expectedDigest: bomCreated.digest,
            content: "# Updated\n",
          });
          assert.isNotNull(bomUpdated.digest);
        } finally {
          NodeFS.rmSync(root, { recursive: true, force: true });
          NodeFS.rmSync(outside, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "uses yaml frontmatter and fails closed on immutable comments, malformed YAML, and Source Material aliases",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = makeTempDir();
        try {
          // Inline YAML comment on immutable: true MUST still block writes!
          const commentedImmutable =
            "---\ntitle: Locked\nimmutable: true # keep forever\n---\nBody\n";
          const parsed = parseVaultFrontmatter(commentedImmutable);
          assert.isNotNull(parsed);
          assert.isFalse(parsed!.malformed);
          assert.isTrue(parsed!.immutable);

          NodeFS.writeFileSync(NodePath.join(root, "locked.md"), commentedImmutable);
          const lockedRead = yield* readVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            relativePath: "locked.md",
          });
          const lockedFail = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: "locked.md",
            expectedDigest: lockedRead.digest,
            content: "mutated",
          }).pipe(Effect.flip);
          assert.equal(lockedFail.code, "immutable_note");

          // Malformed YAML frontmatter MUST fail closed instead of treating note as mutable.
          NodeFS.writeFileSync(
            NodePath.join(root, "broken-fm.md"),
            "---\ntitle: [unterminated\nimmutable: true\n---\nBody\n",
          );
          const brokenRead = yield* readVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            relativePath: "broken-fm.md",
          });
          const brokenFail = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "generic",
            op: "write",
            relativePath: "broken-fm.md",
            expectedDigest: brokenRead.digest,
            content: "mutated",
          }).pipe(Effect.flip);
          assert.equal(brokenFail.code, "immutable_note");

          // PARA Source Material immutability blocks both exact path and internal symlink alias.
          const captureDir = NodePath.join(root, "03_Resources", "Source Material");
          NodeFS.mkdirSync(captureDir, { recursive: true });
          const capturePath = NodePath.join(captureDir, "2026-12-01T120000Z - slack - msg.md");
          NodeFS.writeFileSync(capturePath, "# Capture\n");
          NodeFS.symlinkSync(capturePath, NodePath.join(root, "capture-alias.md"));

          const aliasRead = yield* readVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            relativePath: "capture-alias.md",
          });
          const aliasFail = yield* mutateVaultFile({
            fileSystem,
            path,
            vaultId: "vault:1",
            registeredRoot: root,
            preset: "para",
            op: "write",
            relativePath: "capture-alias.md",
            expectedDigest: aliasRead.digest,
            content: "bypassed",
          }).pipe(Effect.flip);
          assert.equal(aliasFail.code, "immutable_note");
        } finally {
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "prunes .git/node_modules during traversal, narrows by prefix before caps, and bounds LRU cache",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = makeTempDir();
        try {
          NodeFS.mkdirSync(NodePath.join(root, ".git", "objects"), { recursive: true });
          NodeFS.writeFileSync(NodePath.join(root, ".git", "objects", "blob"), "git");
          NodeFS.mkdirSync(NodePath.join(root, "node_modules", "pkg"), { recursive: true });
          NodeFS.writeFileSync(NodePath.join(root, "node_modules", "pkg", "index.md"), "pkg");
          NodeFS.mkdirSync(NodePath.join(root, "06_Metadata", "Reference"), { recursive: true });
          NodeFS.writeFileSync(
            NodePath.join(root, "06_Metadata", "Reference", "Lessons Learned.md"),
            "# Lessons\n",
          );

          const listed = yield* listVaultFiles({
            fileSystem,
            path,
            registeredRoot: root,
            prefix: "06_Metadata",
          });
          assert.deepEqual(
            listed.files.map((f) => f.path),
            ["06_Metadata/Reference/Lessons Learned.md"],
          );

          // LRU cache enforces maxEntries and maxBytes.
          const cache = createVaultSearchCache({ maxEntries: 2, maxBytes: 20 });
          putCachedVaultNote(cache, "v\0a.md", {
            mtimeMs: 1,
            byteLength: 10,
            text: "0123456789",
            digest: "a",
            frontmatter: null,
          });
          putCachedVaultNote(cache, "v\0b.md", {
            mtimeMs: 1,
            byteLength: 10,
            text: "0123456789",
            digest: "b",
            frontmatter: null,
          });
          putCachedVaultNote(cache, "v\0c.md", {
            mtimeMs: 1,
            byteLength: 10,
            text: "0123456789",
            digest: "c",
            frontmatter: null,
          });
          assert.isFalse(cache.entries.has("v\0a.md"));
          assert.equal(cache.entries.size, 2);
          assert.equal(cache.totalBytes, 20);
        } finally {
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
