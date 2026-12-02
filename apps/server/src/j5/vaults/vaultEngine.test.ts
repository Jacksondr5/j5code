// @effect-diagnostics nodeBuiltinImport:off - test fixture setup on temp directories.
import { assert, describe, it } from "@effect/vitest";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  createVaultSearchCache,
  listVaultFiles,
  mutateVaultFile,
  readVaultFile,
  searchVaultFiles,
  validateVaultDirectory,
} from "./vaultEngine.ts";
import { buildMemoryVaultStarterFiles } from "./vaultStarter.ts";

const makeTempVault = (starter: "para" | "blank") => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-engine-test-"));
  for (const file of buildMemoryVaultStarterFiles({ name: "Test Vault", starter })) {
    const full = NodePath.join(dir, file.relativePath);
    NodeFS.mkdirSync(NodePath.dirname(full), { recursive: true });
    NodeFS.writeFileSync(full, file.content, "utf8");
  }
  NodeChildProcess.execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  return dir;
};

describe("vaultEngine", () => {
  it.effect(
    "enforces CAS writes, move destination safety, immutability, and case-insensitive secret guards",
    () =>
      Effect.gen(function* () {
        const dir = makeTempVault("para");
        try {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          // Create-only write succeeds with expectedDigest: null.
          const created = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "00_Inbox/note.md",
            content: "# Draft\nInitial body\n",
            expectedDigest: null,
          });
          assert.isString(created.digest);

          // Second create-only write fails with already_exists.
          const dup = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "00_Inbox/note.md",
            content: "Overwrite attempt",
            expectedDigest: null,
          }).pipe(Effect.flip);
          assert.equal(dup.code, "already_exists");

          // Stale digest fails; matching digest succeeds.
          const stale = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "00_Inbox/note.md",
            content: "Updated",
            expectedDigest: "0".repeat(64),
          }).pipe(Effect.flip);
          assert.equal(stale.code, "stale_digest");

          const updated = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "00_Inbox/note.md",
            content: "# Draft\nUpdated body\n",
            expectedDigest: created.digest,
          });
          assert.notEqual(updated.digest, created.digest);

          // Move refuses occupied destination, succeeds to free destination.
          yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "04_Archive/existing.md",
            content: "occupied",
            expectedDigest: null,
          });
          const occupied = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "move",
            relativePath: "00_Inbox/note.md",
            destination: "04_Archive/existing.md",
            expectedDigest: updated.digest,
          }).pipe(Effect.flip);
          assert.equal(occupied.code, "destination_exists");

          // Move refuses restricted destination (.GIT / .ENV).
          const forbiddenMove = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "move",
            relativePath: "00_Inbox/note.md",
            destination: ".GIT/hooks/pre-commit",
            expectedDigest: updated.digest,
          }).pipe(Effect.flip);
          assert.equal(forbiddenMove.code, "invalid_path");

          const moved = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "move",
            relativePath: "00_Inbox/note.md",
            destination: "04_Archive/moved.md",
            expectedDigest: updated.digest,
          });
          assert.equal(moved.destination, "04_Archive/moved.md");

          // Immutable frontmatter blocks overwrite and delete.
          const imm = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "03_Resources/Decisions/locked.md",
            content: "---\ntype: decision\nimmutable: true\n---\n# Locked\n",
            expectedDigest: null,
          });
          const immOverwrite = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "03_Resources/Decisions/locked.md",
            content: "tampered",
            expectedDigest: imm.digest,
          }).pipe(Effect.flip);
          assert.equal(immOverwrite.code, "immutable_note");

          // PARA Source Material capture blocks overwrite even without immutable frontmatter.
          const capture = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "03_Resources/Source Material/2026-12-01T100000Z - jira - PROJ-1.md",
            content: "# Snapshot\n",
            expectedDigest: null,
          });
          const captureOverwrite = yield* mutateVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            preset: "para",
            op: "write",
            relativePath: "03_Resources/Source Material/2026-12-01T100000Z - jira - PROJ-1.md",
            content: "# Edited\n",
            expectedDigest: capture.digest,
          }).pipe(Effect.flip);
          assert.equal(captureOverwrite.code, "immutable_note");

          // Case-insensitive secret paths blocked across read, list, and symlink alias.
          NodeFS.writeFileSync(NodePath.join(dir, ".ENV"), "SECRET=123\n");
          NodeFS.symlinkSync(NodePath.join(dir, ".ENV"), NodePath.join(dir, "alias.md"));
          const readSecret = yield* readVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            relativePath: ".ENV",
          }).pipe(Effect.flip);
          assert.equal(readSecret.code, "invalid_path");
          const readAlias = yield* readVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            relativePath: "alias.md",
          }).pipe(Effect.flip);
          assert.equal(readAlias.code, "invalid_path");

          const listed = yield* listVaultFiles({ fileSystem: fs, path, rootPath: dir });
          const paths = listed.files.map((f) => f.path);
          assert.notInclude(paths, ".ENV");
          assert.notInclude(paths, "alias.md");

          // Binary files are rejected cleanly on read.
          NodeFS.writeFileSync(
            NodePath.join(dir, "05_Attachments/image.bin"),
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
          );
          const readBin = yield* readVaultFile({
            fileSystem: fs,
            path,
            vaultId: "vault:1",
            rootPath: dir,
            relativePath: "05_Attachments/image.bin",
          }).pipe(Effect.flip);
          assert.equal(readBin.code, "binary_file");
        } finally {
          NodeFS.rmSync(dir, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "ranks PARA intent searches with separate lastVerified vs modifiedAt and runs PARA + Generic validation",
    () =>
      Effect.gen(function* () {
        const dir = makeTempVault("para");
        try {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const cache = createVaultSearchCache();

          NodeFS.mkdirSync(NodePath.join(dir, "01_Projects/Billing Migration"), {
            recursive: true,
          });
          NodeFS.writeFileSync(
            NodePath.join(dir, "01_Projects/Billing Migration/README.md"),
            [
              "---",
              "type: project",
              "title: Billing Migration",
              "status: active",
              "created: 2026-11-01",
              "updated: 2026-11-28",
              "last_verified: 2026-11-29",
              "owner: Florian",
              "sensitivity: internal",
              "---",
              "# Billing Migration",
              "Tracks DIGENG-4242 retry policy and links [[Lessons Learned]].",
            ].join("\n"),
          );
          NodeFS.writeFileSync(
            NodePath.join(
              dir,
              "03_Resources/Source Material/2026-11-20T120000Z - jira - DIGENG-4242.md",
            ),
            [
              "---",
              "type: source-capture",
              "source_type: jira",
              "captured_at: 2026-11-20T12:00:00Z",
              "sensitivity: internal",
              "immutable: true",
              "---",
              "# Billing Migration raw dump",
              "DIGENG-4242 raw issue body.",
            ].join("\n"),
          );

          // Resume mode ranks canonical Project README above Source Material raw dump.
          const searched = yield* searchVaultFiles({
            fileSystem: fs,
            path,
            cache,
            vaults: [{ vaultId: "vault:1", name: "Work", rootPath: dir, preset: "para" }],
            query: "Billing Migration DIGENG-4242",
            mode: "resume",
            limit: 10,
          });
          assert.isAtLeast(searched.hits.length, 2);
          assert.equal(searched.hits[0]!.relativePath, "01_Projects/Billing Migration/README.md");
          assert.equal(searched.hits[0]!.lastVerified, "2026-11-29");
          assert.isString(searched.hits[0]!.modifiedAt);
          assert.notEqual(searched.hits[0]!.lastVerified, searched.hits[0]!.modifiedAt);

          // Valid PARA vault passes doctor with 0 errors (and README.md inside Source Material is exempt from untracked error).
          NodeChildProcess.execFileSync("git", ["add", "03_Resources/Source Material/README.md"], {
            cwd: dir,
            stdio: "ignore",
          });
          const cleanReport = yield* validateVaultDirectory({
            fileSystem: fs,
            path,
            rootPath: dir,
            preset: "para",
            nowIso: "2026-12-01T17:00:00.000Z",
          });
          assert.isTrue(cleanReport.ok, JSON.stringify(cleanReport.errors));

          // Broken WikiLink + missing project README + bad daily name trigger PARA doctor errors.
          NodeFS.mkdirSync(NodePath.join(dir, "01_Projects/BrokenProject"), { recursive: true });
          NodeFS.writeFileSync(
            NodePath.join(dir, "00_Inbox/Daily/not-a-date.md"),
            "---\ntype: daily\n---\nBroken [[NonExistentNote]]\n",
          );
          const badReport = yield* validateVaultDirectory({
            fileSystem: fs,
            path,
            rootPath: dir,
            preset: "para",
            nowIso: "2026-12-01T17:01:00.000Z",
          });
          assert.isFalse(badReport.ok);
          const checks = new Set(badReport.errors.map((e) => e.check));
          assert.isTrue(checks.has("structure"));
          assert.isTrue(checks.has("frontmatter"));
          assert.isTrue(checks.has("links"));
          assert.isTrue(checks.has("naming"));

          // Generic preset on the same folder flags broken links only (no PARA structure/naming errors).
          const genericReport = yield* validateVaultDirectory({
            fileSystem: fs,
            path,
            rootPath: dir,
            preset: "generic",
            nowIso: "2026-12-01T17:02:00.000Z",
          });
          assert.isFalse(genericReport.ok);
          assert.deepEqual([...new Set(genericReport.errors.map((e) => e.check))], ["links"]);
        } finally {
          NodeFS.rmSync(dir, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
