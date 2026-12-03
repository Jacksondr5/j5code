// @effect-diagnostics nodeBuiltinImport:off - test fixture setup on temp directories.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { validateVaultDirectory } from "./vaultDoctor.ts";
import { createVaultSearchCache } from "./vaultFs.ts";
import { searchVaults } from "./vaultSearch.ts";
import { buildMemoryVaultStarterFiles } from "./vaultStarter.ts";

const makeTempDir = () =>
  NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-sd-")));

describe("vaultSearch & vaultDoctor", () => {
  it.effect(
    "searches 06_Metadata/Reference and Workflows while skipping Templates/State and ranking PARA intent",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = makeTempDir();
        try {
          for (const f of buildMemoryVaultStarterFiles({ name: "Eng", starter: "para" })) {
            const full = NodePath.join(root, f.relativePath);
            NodeFS.mkdirSync(NodePath.dirname(full), { recursive: true });
            NodeFS.writeFileSync(full, f.content);
          }
          NodeFS.writeFileSync(
            NodePath.join(root, "06_Metadata", "Reference", "Lessons Learned.md"),
            "# Lessons Learned\n\nAlways verify webhook idempotency keys.\n",
          );
          NodeFS.writeFileSync(
            NodePath.join(root, "06_Metadata", "Templates", "Decision Template.md"),
            "# Template\n\nAlways verify webhook idempotency keys.\n",
          );
          NodeFS.mkdirSync(NodePath.join(root, "01_Projects", "Payments"), { recursive: true });
          NodeFS.writeFileSync(
            NodePath.join(root, "01_Projects", "Payments", "README.md"),
            "---\ntitle: Payments\ntype: project\nstatus: active\ncreated: 2026-12-01\nupdated: 2026-12-02\nlast_verified: 2026-12-02\nowner: Alice\nsensitivity: internal\n---\n# Payments\n\nWebhook idempotency rollout.\n",
          );

          const cache = createVaultSearchCache();
          const res = yield* searchVaults({
            fileSystem,
            path,
            vaults: [{ vaultId: "vault:1", name: "Eng", rootPath: root, preset: "para" }],
            query: "webhook idempotency",
            mode: "resume",
            nowIso: "2026-12-03T00:00:00.000Z",
            cache,
          });
          const paths = res.hits.map((h) => h.relativePath);
          assert.include(paths, "06_Metadata/Reference/Lessons Learned.md");
          assert.include(paths, "01_Projects/Payments/README.md");
          assert.notInclude(paths, "06_Metadata/Templates/Decision Template.md");
          assert.equal(res.hits[0]?.relativePath, "01_Projects/Payments/README.md");
          assert.equal(res.hits[0]?.lastVerified, "2026-12-02");
        } finally {
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "validates vendor-neutral PARA structure, ignores inline backtick links, and limits project README checks to depth 2",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = makeTempDir();
        try {
          for (const f of buildMemoryVaultStarterFiles({ name: "Eng", starter: "para" })) {
            const full = NodePath.join(root, f.relativePath);
            NodeFS.mkdirSync(NodePath.dirname(full), { recursive: true });
            NodeFS.writeFileSync(full, f.content);
          }
          // Extra user folder & removed LICENSE must NOT cause private-allowlist failures.
          NodeFS.mkdirSync(NodePath.join(root, "CustomScripts"), { recursive: true });
          NodeFS.rmSync(NodePath.join(root, "LICENSE"), { force: true });

          // Project root README with valid frontmatter + nested docs/README.md without project frontmatter.
          NodeFS.mkdirSync(NodePath.join(root, "01_Projects", "Payments", "docs"), {
            recursive: true,
          });
          NodeFS.writeFileSync(
            NodePath.join(root, "01_Projects", "Payments", "README.md"),
            "---\ntitle: Payments\ntype: project\nstatus: active\ncreated: 2026-12-01\nupdated: 2026-12-02\nlast_verified: 2026-12-02\nowner: Alice\nsensitivity: internal\n---\nExample syntax: `[[NotARealLink]]` and `[example](missing.md)`.\n",
          );
          NodeFS.writeFileSync(
            NodePath.join(root, "01_Projects", "Payments", "docs", "README.md"),
            "# Subfolder docs\n\nPlain reference.\n",
          );

          const report = yield* validateVaultDirectory({
            fileSystem,
            path,
            registeredRoot: root,
            preset: "para",
            nowIso: "2026-12-03T00:00:00.000Z",
            runGitLines: () => Effect.succeed([]),
          });
          assert.isTrue(report.ok, JSON.stringify(report.errors));
          assert.deepEqual(report.errors, []);

          // Real broken link outside backticks IS flagged.
          NodeFS.writeFileSync(
            NodePath.join(root, "00_Inbox", "Daily", "2026-12-03.md"),
            "---\ntitle: Daily\ntype: daily\ndate: 2026-12-03\ncreated: 2026-12-03\nupdated: 2026-12-03\n---\nSee [[Does Not Exist]].\n",
          );
          const withBroken = yield* validateVaultDirectory({
            fileSystem,
            path,
            registeredRoot: root,
            preset: "para",
            nowIso: "2026-12-03T00:00:00.000Z",
            runGitLines: () => Effect.succeed([".env.production"]),
          });
          assert.isFalse(withBroken.ok);
          assert.isTrue(withBroken.errors.some((e) => e.check === "links"));
          assert.isTrue(withBroken.errors.some((e) => e.check === "git"));
        } finally {
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
