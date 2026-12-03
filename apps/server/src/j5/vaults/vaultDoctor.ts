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

import {
  isForbiddenVaultRelativePath,
  isPathWithin,
  looksBinary,
} from "../persistence/pathJail.ts";
import {
  assertRegisteredVaultRoot,
  parseVaultFrontmatter,
  stripMarkdownCode,
  walkSafeVaultFiles,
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

/**
 * On-demand structural, frontmatter, link, and Git hygiene validator.
 * Generic preset checks universal YAML syntax, links, and tracked secret filenames;
 * PARA preset adds required PARA roots, project/area README control pages, type-keyed
 * frontmatter fields, and naming checks (vendor-neutral, no private top-level allowlist).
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
        const present = yield* input.fileSystem
          .exists(input.path.join(realRoot, root))
          .pipe(Effect.orElseSucceed(() => false));
        if (!present) err("structure", root, "required PARA root is missing");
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

    const contentByRel = new Map<string, string>();
    for (const file of mdFiles) {
      if (file.byteLength > MEMORY_VAULT_MAX_NOTE_BYTES) continue;
      const bytes = yield* Effect.result(input.fileSystem.readFile(file.realPath));
      if (Result.isFailure(bytes) || looksBinary(bytes.success)) continue;
      const text = new TextDecoder().decode(bytes.success);
      contentByRel.set(file.relativePath, text);

      const fm = parseVaultFrontmatter(text);
      if (fm?.malformed) {
        err("frontmatter", file.relativePath, "frontmatter is not valid YAML");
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
        const dirDepth = spec.dir.split("/").length;
        for (const file of mdFiles) {
          if (!file.relativePath.startsWith(prefix)) continue;
          const parts = file.relativePath.split("/");
          if (spec.pathSegment && !parts.includes(spec.pathSegment)) continue;
          const base = parts.at(-1) ?? "";
          if (spec.depthTwoReadme) {
            // Only project/area control pages at `<dir>/<name>/README.md` require project/area frontmatter.
            if (base !== "README.md" || parts.length !== dirDepth + 2) continue;
          } else if (base === "README.md") {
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
