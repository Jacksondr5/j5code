import {
  MEMORY_VAULT_MAX_FILES,
  MEMORY_VAULT_MAX_NOTE_BYTES,
  type MemoryVaultDoctorIssue,
  type MemoryVaultDoctorReport,
  type MemoryVaultMcpFailure,
  type MemoryVaultPreset,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";

import { isForbiddenVaultRelativePath, looksBinary } from "../persistence/pathJail.ts";
import {
  assertRegisteredVaultRoot,
  assertSafeVaultPath,
  parseVaultFrontmatter,
  stripMarkdownCode,
  walkSafeVaultFiles,
  type ParsedFrontmatter,
} from "./vaultFs.ts";

const PARA_ROOTS = [
  "00_Inbox",
  "01_Projects",
  "02_Areas",
  "03_Resources",
  "04_Archive",
  "05_Attachments",
  "06_Metadata",
] as const;

const MAX_DOCTOR_READ_BYTES = 64 * 1024 * 1024;

const PARA_REQUIRED_FIELDS: Readonly<Record<string, ReadonlyArray<string>>> = {
  daily: ["title", "type", "date", "created", "updated"],
  project: [
    "title",
    "type",
    "status",
    "created",
    "updated",
    "last_verified",
    "owner",
    "sensitivity",
  ],
  area: ["title", "type", "status", "created", "updated", "owner", "sensitivity"],
  meeting: ["title", "type", "date", "created", "updated", "sensitivity"],
  "prepared-prompt": [
    "title",
    "type",
    "status",
    "created",
    "updated",
    "last_verified",
    "sensitivity",
  ],
  decision: ["title", "type", "status", "created", "updated", "last_verified", "sensitivity"],
  system: ["title", "type", "status", "created", "updated", "last_verified", "sensitivity"],
  playbook: ["title", "type", "status", "created", "updated", "last_verified", "sensitivity"],
  insight: ["title", "type", "status", "created", "updated", "last_verified", "sensitivity"],
  capture: ["title", "type", "source_type", "captured_at", "immutable", "sensitivity"],
};

interface FrontmatterScopeSpec {
  readonly dir: string;
  readonly expectType: string;
  readonly depthTwoReadme?: boolean;
  readonly pathSegment?: string;
}

const PARA_FRONTMATTER_SPECS: ReadonlyArray<FrontmatterScopeSpec> = [
  { dir: "00_Inbox/Daily", expectType: "daily" },
  { dir: "00_Inbox/Meetings", expectType: "meeting" },
  { dir: "00_Inbox/Prepared Prompts", expectType: "prepared-prompt" },
  { dir: "01_Projects", expectType: "project", depthTwoReadme: true },
  { dir: "02_Areas", expectType: "area", depthTwoReadme: true },
  { dir: "03_Resources/Decisions", expectType: "decision" },
  { dir: "03_Resources/Systems", expectType: "system" },
  { dir: "03_Resources/Playbooks", expectType: "playbook" },
  { dir: "03_Resources/Insights", expectType: "insight" },
  { dir: "03_Resources/Source Material", expectType: "capture" },
  { dir: "04_Archive/Projects", expectType: "project", depthTwoReadme: true },
];

function decodeUriComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export type VaultGitLinesRunner = (
  cwd: string,
  args: ReadonlyArray<string>,
) => Effect.Effect<ReadonlyArray<string> | null>;

function checkParaFrontmatterForFile(
  relativePath: string,
  fm: ParsedFrontmatter | null,
  err: (check: string, file: string, message: string) => void,
  warn: (check: string, file: string, message: string) => void,
): void {
  const parts = relativePath.split("/");
  const base = parts.at(-1) ?? "";
  for (const spec of PARA_FRONTMATTER_SPECS) {
    if (!relativePath.startsWith(`${spec.dir}/`)) continue;
    const dirDepth = spec.dir.split("/").length;
    if (spec.pathSegment && !parts.includes(spec.pathSegment)) continue;
    if (spec.depthTwoReadme) {
      if (base !== "README.md" || parts.length !== dirDepth + 2) continue;
    } else if (base === "README.md") {
      continue;
    }

    if (fm === null) {
      err("frontmatter", relativePath, "missing YAML frontmatter");
      return;
    }
    if (fm.malformed) return;
    const noteType = (fm.fields.type ?? "").trim();
    if (!noteType) {
      err("frontmatter", relativePath, "frontmatter has no `type` field");
      return;
    }
    if (noteType !== spec.expectType) {
      warn(
        "frontmatter",
        relativePath,
        `type is \`${noteType}\`, expected \`${spec.expectType}\` for ${spec.dir}`,
      );
    }
    const required = PARA_REQUIRED_FIELDS[noteType];
    if (!required) {
      warn("frontmatter", relativePath, `unknown note type \`${noteType}\``);
      return;
    }
    for (const field of required) {
      if (!(field in fm.fields) || fm.fields[field] === "") {
        err(
          "frontmatter",
          relativePath,
          `missing required field \`${field}\` for type \`${noteType}\``,
        );
      }
    }
    return;
  }
}

/**
 * On-demand structural, frontmatter, link, and Git hygiene validator.
 * Streams one note at a time (bounded total bytes, zero full-vault retention) and routes all
 * directory and relative-link checks through the registered-root `assertSafeVaultPath` boundary.
 */
export const validateVaultDirectory = Effect.fn("j5.vaults.validateVaultDirectory")(
  function* (input: {
    readonly fileSystem: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly registeredRoot: string;
    readonly preset: MemoryVaultPreset;
    readonly nowIso: string;
    readonly runGitLines?: VaultGitLinesRunner | undefined;
  }): Effect.fn.Return<MemoryVaultDoctorReport, MemoryVaultMcpFailure> {
    const realRoot = yield* assertRegisteredVaultRoot(input.fileSystem, input.registeredRoot);
    const errors: Array<MemoryVaultDoctorIssue> = [];
    const warnings: Array<MemoryVaultDoctorIssue> = [];
    const err = (check: string, file: string, message: string) =>
      errors.push({ check, file, message });
    const warn = (check: string, file: string, message: string) =>
      warnings.push({ check, file, message });

    if (input.preset === "para") {
      for (const root of PARA_ROOTS) {
        const checked = yield* Effect.result(
          assertSafeVaultPath({ path: input.path, registeredRoot: realRoot, relativePath: root }),
        );
        if (Result.isFailure(checked) || !checked.success.exists || !checked.success.isDirectory) {
          err("structure", root, "required PARA root is missing");
        }
      }
      for (const parent of ["01_Projects", "02_Areas"]) {
        const parentChecked = yield* Effect.result(
          assertSafeVaultPath({ path: input.path, registeredRoot: realRoot, relativePath: parent }),
        );
        if (
          Result.isFailure(parentChecked) ||
          !parentChecked.success.exists ||
          !parentChecked.success.isDirectory
        ) {
          continue;
        }
        const children = yield* input.fileSystem
          .readDirectory(parentChecked.success.resolvedPath)
          .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
        for (const child of children) {
          const childRel = `${parent}/${child}`;
          const childChecked = yield* Effect.result(
            assertSafeVaultPath({
              path: input.path,
              registeredRoot: realRoot,
              relativePath: childRel,
            }),
          );
          if (
            Result.isFailure(childChecked) ||
            !childChecked.success.exists ||
            !childChecked.success.isDirectory
          ) {
            continue;
          }
          const readmeChecked = yield* Effect.result(
            assertSafeVaultPath({
              path: input.path,
              registeredRoot: realRoot,
              relativePath: `${childRel}/README.md`,
            }),
          );
          if (
            Result.isFailure(readmeChecked) ||
            !readmeChecked.success.exists ||
            !readmeChecked.success.isFile
          ) {
            err("structure", childRel, "folder has no README.md control page");
          }
        }
      }
    }

    const walked = yield* walkSafeVaultFiles({
      path: input.path,
      registeredRoot: realRoot,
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

    let totalReadBytes = 0;
    for (const file of mdFiles) {
      if (file.byteLength > MEMORY_VAULT_MAX_NOTE_BYTES) continue;
      if (totalReadBytes + file.byteLength > MAX_DOCTOR_READ_BYTES) {
        warn(
          "limits",
          ".",
          "Vault validation reached the 64 MB per-run read cap; some remaining files were skipped.",
        );
        break;
      }
      const bytes = yield* Effect.result(input.fileSystem.readFile(file.realPath));
      if (Result.isFailure(bytes)) continue;
      totalReadBytes += bytes.success.byteLength;
      if (looksBinary(bytes.success)) continue;
      const text = new TextDecoder().decode(bytes.success);

      const fm = parseVaultFrontmatter(text);
      if (fm?.malformed) {
        err("frontmatter", file.relativePath, "frontmatter is not valid YAML");
      }

      if (input.preset === "para") {
        checkParaFrontmatterForFile(file.relativePath, fm, err, warn);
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

      if (file.relativePath.startsWith("06_Metadata/Templates/")) continue;
      const stripped = stripMarkdownCode(text);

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

      const fileDirRel = input.path.dirname(file.relativePath);
      for (const match of stripped.matchAll(/\]\(([^)\s]+)\)/g)) {
        const raw = match[1]!;
        if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("#")) continue;
        const clean = decodeUriComponentSafe(raw.split("#")[0]!);
        if (!clean) continue;
        const candidateRel = input.path
          .normalize(fileDirRel === "." ? clean : `${fileDirRel}/${clean}`)
          .replaceAll("\\", "/");
        const checkedLink = yield* Effect.result(
          assertSafeVaultPath({
            path: input.path,
            registeredRoot: realRoot,
            relativePath: candidateRel,
          }),
        );
        if (Result.isFailure(checkedLink) || !checkedLink.success.exists) {
          err("links", file.relativePath, `broken relative link (${raw})`);
        }
      }
    }

    const tracked = input.runGitLines ? yield* input.runGitLines(realRoot, ["ls-files"]) : null;

    if (tracked === null) {
      warn("git", ".", "git ls-files unavailable; skipping tracked-file hygiene checks");
    } else {
      for (const file of tracked) {
        if (isForbiddenVaultRelativePath(file)) {
          err("git", file, "tracked file matches a forbidden secret or credential filename");
        }
        if (input.preset === "para") {
          const base = file.split("/").at(-1) ?? "";
          if (file.startsWith("03_Resources/Source Material/") && base !== "README.md") {
            warn(
              "git",
              file,
              "raw source capture is tracked in git; keep untracked unless intentionally shared",
            );
          }
          if (file.startsWith("06_Metadata/State/") && base !== "README.md") {
            warn("git", file, "machine-local state file is tracked in git");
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
