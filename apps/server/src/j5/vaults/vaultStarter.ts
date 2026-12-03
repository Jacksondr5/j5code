import type { MemoryVaultStarterKind } from "@t3tools/contracts/j5";

const MIT_LICENSE = `MIT License

Derived from the Claudesidian PARA starter by Noah Brier and fh-memory conventions.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

const GITIGNORE = `.DS_Store
.tmp/
03_Resources/Source Material/**
!03_Resources/Source Material/README.md
!03_Resources/Source Material/**/README.md
06_Metadata/State/**
!06_Metadata/State/README.md
.env
.env.*
`;

const PARA_AGENTS_MD = (vaultName: string) => `# ${vaultName}: Memory Vault Contract

This vault is {{owner}}'s durable operating memory. Read this file and \`06_Metadata/Context/\`
before making meaningful updates.

## Source authority

- Authoritative external systems (issue tracker, git/PR host, shared docs) own live execution state.
- This vault owns personal synthesis, cross-system project context, daily focus, decisions, and
  sourced reusable knowledge.
- Never present a cached note or earlier daily note as live status. Record \`last_verified\` or an
  evidence link near mutable claims.

## PARA structure

- \`00_Inbox/\`: temporary captures, current daily notes, prepared prompts, unprocessed meetings.
- \`01_Projects/\`: time-bound outcomes with a clear finish line (each folder has a \`README.md\`).
- \`02_Areas/\`: ongoing responsibilities and standards (each folder has a \`README.md\`).
- \`03_Resources/\`: stable reusable knowledge and immutable point-in-time source captures.
- \`04_Archive/\`: completed, superseded, or inactive material.
- \`05_Attachments/\`: approved non-Markdown supporting files.
- \`06_Metadata/\`: read-first context, templates, workflows, reference lessons, and local state.

Do not add a new top-level folder without recording that decision here.

## Working rules

1. Search before writing (\`j5_vault_search\`) to update the canonical note instead of creating duplicates.
2. Preserve immutable captures (\`immutable: true\` / \`03_Resources/Source Material/\`) unchanged;
   write a new timestamped capture when an external source changes.
3. Update notes for meaning (decisions, blockers, milestones, reusable learning), not raw activity logs.
4. Preserve history through supersession and archiving rather than destructive rewrites.
5. Never store secrets, tokens, credentials, customer data, or unnecessary PII.
6. Run \`j5_vault_validate\` after structural or frontmatter edits.
7. Never commit or push Git changes unless the user explicitly asks in the current turn.
`;

const PARA_BOOTSTRAP_MD = (vaultName: string) => `# Setup Interview: Personalize ${vaultName}

You are setting up a brand-new J5 Code Memory Vault for the user. Your job: interview the user,
personalize this vault to their real needs, validate everything by running it, and leave the vault
ready for daily use.

Before asking your first question, read \`AGENTS.md\`, \`06_Metadata/Reference/Lessons Learned.md\`,
and skim \`06_Metadata/Templates/\`.

## Phase 1: Interview

Ask **one question per turn**, in plain chat text. Never send a wall of questions at once.
Reformulate what you understood back to the user so they can correct you early.

1. **Who they are and what this vault is for.** Name, role, timezone, primary repositories or areas
   of work, and their actual systems of record (for example Jira/Confluence/GitHub, Linear/Notion,
   or local-only).
2. **Human gates and boundaries.** What agents must never do without explicit approval (merges, PR
   creation, external posts, deployments, Git commits/pushes) and any sensitivity/PII boundaries.
3. **Conventions and workflows.** Preferred naming/identifier rules, prose style, and which loops
   they want (daily brief, project lifecycle, meeting notes, weekly review).
4. **Optional private Git backup.** Ask whether they want to connect a private Git remote later
   (never push without explicit approval).

Confirm the full plan in one short summary and get a yes before writing.

## Phase 2: Personalize

1. Replace \`{{owner}}\` and \`{{timezone}}\` in \`AGENTS.md\` and \`06_Metadata/Templates/\`.
2. Update \`AGENTS.md\` with their systems of record, human gates, and conventions.
3. Create concise context notes in \`06_Metadata/Context/\` (frontmatter \`type: context\`).
4. Do NOT move the vault directory or install global harness skill symlinks: J5 Code manages the
   vault path and per-scope activation through the Brain control and Settings.

## Phase 3: Validate and hand off

1. Create one real initial note from the interview (for example today's daily note or an initial
   project page).
2. Call \`j5_vault_validate\` and resolve any errors until it passes cleanly.
3. Call \`j5_vault_search\` for a term from the interview to prove retrieval finds the new note.
4. Tell the user the vault is ready and that they can click **Finish** in the Brain popover (and
   enable the vault on any Server, Project, or Thread they choose).
`;

const BLANK_AGENTS_MD = (vaultName: string) => `# ${vaultName}: Memory Vault Contract

This vault is {{owner}}'s durable Markdown operating memory. Read this file before updating notes.

## Rules

1. Search before writing (\`j5_vault_search\`) to avoid duplicate notes.
2. Record \`last_verified\` on mutable claims; never present cached notes as live status.
3. Preserve immutable notes (\`immutable: true\`) unchanged.
4. Never store secrets, tokens, credentials, or unnecessary PII.
5. Never commit or push Git changes unless explicitly asked.
`;

const BLANK_BOOTSTRAP_MD = (vaultName: string) => `# Setup Interview: Configure ${vaultName}

Interview the user **one question per turn** in plain chat to tailor this blank Memory Vault:

1. Purpose, owner, timezone, and the topics or projects this vault covers.
2. Preferred folder layout and note templates.
3. Human gates, sensitivity rules, and optional private Git remote backup.

Confirm the plan in a short summary, update \`AGENTS.md\`, create the initial structure and one seed
note using \`j5_vault_write\`, verify with \`j5_vault_validate\` and \`j5_vault_search\`, and let the
user know they can click **Finish** in the Brain popover.
`;

const LESSONS_LEARNED_MD = `---
type: reference
title: Lessons Learned
status: active
created: 2026-01-01
owner: "{{owner}}"
sensitivity: internal
---

# Lessons Learned

1. Never present a cached note as live status: stamp mutable claims with \`last_verified\`.
2. Search before writing so durable facts stay in one canonical note.
3. Keep raw source captures immutable; write a new timestamped capture when sources change.
4. Keep secrets, tokens, credentials, and unnecessary PII out of the vault.
`;

const PROJECT_TEMPLATE_MD = `---
type: project
title: "{{title}}"
status: active
created: "{{date:YYYY-MM-DD}}"
updated: "{{date:YYYY-MM-DD}}"
last_verified: "{{date:YYYY-MM-DD}}"
owner: "{{owner}}"
sensitivity: internal
---

# {{title}}

## Outcome

## Current State

## Decisions & Evidence

## Open Loops
`;

const DAILY_TEMPLATE_MD = `---
title: "Daily Note: {{date:YYYY-MM-DD}}"
type: daily
date: "{{date:YYYY-MM-DD}}"
created: "{{date:YYYY-MM-DD}}"
updated: "{{date:YYYY-MM-DD}}"
status: active
owner: "{{owner}}"
sensitivity: internal
---

# Daily Note: {{date:YYYY-MM-DD}}

## Top Outcomes

## Open Loops & Waiting

## Evidence Ledger
`;

const DECISION_TEMPLATE_MD = `---
type: decision
title: "{{title}}"
status: accepted
created: "{{date:YYYY-MM-DD}}"
updated: "{{date:YYYY-MM-DD}}"
last_verified: "{{date:YYYY-MM-DD}}"
owner: "{{owner}}"
sensitivity: internal
---

# {{title}}

## Context

## Decision

## Consequences
`;

/**
 * Migration interview guide written (only if no BOOTSTRAP.md exists) when importing an existing
 * folder with `mode: "convert_to_para"` so the agent reorganizes notes into PARA safely.
 */
export function buildMemoryVaultConversionBootstrapMd(vaultName: string): string {
  return `# Import & Convert ${vaultName} to PARA

You are helping the user migrate an existing folder of notes into a structured PARA Memory Vault
without losing or overwriting existing content.

Before asking your first question, call \`j5_vault_list\` (with this vault's \`vaultId\`) to survey
the existing files and folders, and read \`AGENTS.md\` and \`06_Metadata/Reference/Lessons Learned.md\`.

## Phase 1: Inventory and Interview

Ask **one question per turn**, in plain chat text.

1. **Inventory confirmation:** Summarize the existing folders and note types you found, and confirm
   the user's owner name, timezone, systems of record, and which parts of their existing notes are
   active projects vs. ongoing areas vs. reusable reference material vs. archive.
2. **Migration strategy:** Confirm whether to reorganize existing notes into \`00_Inbox/\`,
   \`01_Projects/\`, \`02_Areas/\`, \`03_Resources/\`, and \`04_Archive/\` using \`j5_vault_write\`
   (\`op: "move"\`) and add YAML frontmatter, or keep any folders untouched.
3. **Human gates and conventions:** Confirm boundaries (no secrets/PII, no unrequested Git commits
   or pushes) and note conventions.

Summarize the full migration plan and get explicit confirmation before moving or editing notes.

## Phase 2: Personalize and Migrate Safely

1. Update \`AGENTS.md\` and create \`06_Metadata/Context/\` notes from the interview.
2. Move and enrich existing notes carefully using \`j5_vault_write\` with \`expectedDigest\` (never
   discard original content; preserve history via \`04_Archive/\` rather than deleting notes).
3. Ensure every folder under \`01_Projects/\` and \`02_Areas/\` has a \`README.md\` control page with
   valid YAML frontmatter.

## Phase 3: Validate and Hand Off

1. Run \`j5_vault_validate\` and fix structural, frontmatter, or broken-link issues until it passes.
2. Run \`j5_vault_search\` against key topics from the imported notes to verify ranked retrieval.
3. Report what was migrated and let the user know they can click **Finish** in the Brain popover.
`;
}

/** Static file map for initializing a new Memory Vault on disk. */
export function buildMemoryVaultStarterFiles(input: {
  readonly name: string;
  readonly starter: MemoryVaultStarterKind;
}): ReadonlyArray<{ readonly relativePath: string; readonly content: string }> {
  if (input.starter === "blank") {
    return [
      { relativePath: ".gitignore", content: ".DS_Store\n.env\n.env.*\n" },
      {
        relativePath: "README.md",
        content: `# ${input.name}\n\nUser-owned J5 Code Memory Vault.\n`,
      },
      { relativePath: "AGENTS.md", content: BLANK_AGENTS_MD(input.name) },
      { relativePath: "BOOTSTRAP.md", content: BLANK_BOOTSTRAP_MD(input.name) },
      { relativePath: "LICENSE", content: MIT_LICENSE },
    ];
  }

  return [
    { relativePath: ".gitignore", content: GITIGNORE },
    {
      relativePath: "README.md",
      content: `# ${input.name}\n\nStructured PARA Memory Vault for J5 Code.\n`,
    },
    { relativePath: "AGENTS.md", content: PARA_AGENTS_MD(input.name) },
    { relativePath: "BOOTSTRAP.md", content: PARA_BOOTSTRAP_MD(input.name) },
    { relativePath: "LICENSE", content: MIT_LICENSE },
    { relativePath: "00_Inbox/Daily/.gitkeep", content: "" },
    { relativePath: "00_Inbox/Meetings/.gitkeep", content: "" },
    { relativePath: "00_Inbox/Prepared Prompts/.gitkeep", content: "" },
    { relativePath: "01_Projects/.gitkeep", content: "" },
    { relativePath: "02_Areas/.gitkeep", content: "" },
    { relativePath: "03_Resources/Decisions/.gitkeep", content: "" },
    { relativePath: "03_Resources/Insights/.gitkeep", content: "" },
    { relativePath: "03_Resources/Playbooks/.gitkeep", content: "" },
    { relativePath: "03_Resources/Systems/.gitkeep", content: "" },
    {
      relativePath: "03_Resources/Source Material/README.md",
      content: "# Source Material\n\nImmutable point-in-time captures (untracked by Git).\n",
    },
    { relativePath: "04_Archive/Projects/.gitkeep", content: "" },
    { relativePath: "05_Attachments/.gitkeep", content: "" },
    {
      relativePath: "06_Metadata/Context/README.md",
      content: "# Context\n\nRead-first notes about the owner, team, and systems of record.\n",
    },
    { relativePath: "06_Metadata/Reference/Lessons Learned.md", content: LESSONS_LEARNED_MD },
    {
      relativePath: "06_Metadata/State/README.md",
      content: "# State\n\nLocal machine state (untracked by Git).\n",
    },
    { relativePath: "06_Metadata/Templates/Project Template.md", content: PROJECT_TEMPLATE_MD },
    { relativePath: "06_Metadata/Templates/Daily Note Template.md", content: DAILY_TEMPLATE_MD },
    { relativePath: "06_Metadata/Templates/Decision Template.md", content: DECISION_TEMPLATE_MD },
    {
      relativePath: "06_Metadata/Workflows/README.md",
      content: "# Workflows\n\nDurable operating loops customized during vault setup.\n",
    },
  ];
}
