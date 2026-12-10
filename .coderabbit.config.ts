import { defineConfig, type CodeRabbitContext } from "@coderabbitai/config";

const UNGATED_AUTHORS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const isGated = ({ pr }: CodeRabbitContext) => !UNGATED_AUTHORS.has(pr?.authorAssociation ?? "");

export default defineConfig((ctx) => ({
  reviews: {
    high_level_summary: false,
    review_status: false,
    request_changes_workflow: false,
    allow_author_approval: !isGated(ctx),
    auto_review: {
      enabled: true,
    },
    pre_merge_checks: {
      docstrings: { mode: "off" },
      override_requested_reviewers_only: isGated(ctx),
    },
    path_filters: ["!.repos/**"],
    path_instructions: [
      {
        path: "{apps,packages,infra}/**/*.ts",
        instructions: "Hold changed code to the rules in docs/internals/effect-services.md.",
      },
      {
        path: "apps/web/src/**/*.{tsx,css}",
        instructions: "Hold changed code to the rules in docs/internals/web-ui.md.",
      },
      {
        path: "**/*.test.*",
        instructions:
          "Hold changed tests to the rules in docs/internals/testing.md. Request tests only as those rules allow.",
      },
      {
        path: "**",
        instructions:
          "J5's own files are any file this PR adds, any path with a segment starting with j5 (src/j5/, scripts/j5/, apps/j5-marketing/, j5-*.yml, j5.ts), any file named *.j5.*, and AGENTS.md, README.md, .github/pull_request_template.md, FORK.md and BRANDING.md. Treat any other file as upstream's unless upstream does not ship it at the pin, as docs/j5/process/editing-upstream-files.md defines it, and hold an edit to an upstream file to that page. In an upstream file, ask only: could this edit be smaller, or live in a J5 file? Never request guards, null checks, retries, validation, refactors or tests there. Never ask for a J5 test to be moved into an upstream test file. A PR that shrinks the diff from the pin is good.",
      },
    ],
  },
  knowledge_base: {
    code_guidelines: {
      filePatterns: [
        { files: "docs/internals/effect-services.md", applyTo: "{apps,packages,infra}/**/*.ts" },
        { files: "docs/internals/web-ui.md", applyTo: "apps/web/src/**/*.{tsx,css}" },
        { files: "docs/internals/testing.md", applyTo: "{apps,packages,infra}/**/*.{ts,tsx}" },
        { files: "docs/j5/process/editing-upstream-files.md", applyTo: "**" },
      ],
    },
  },
}));
