---
title: "Working in the repo — tool traps, repo facts, and contributor rules"
kind: process
---

# Working in the repo

Durable, non-obvious facts about this repository and its tooling, plus the rules that govern the
code itself. Each entry earned its place by producing a wrong conclusion, a broken CI run, or a
rebase tax at least once. The test for what belongs here: **is it a fact about the codebase?**
How the fleet or its operator works — gates, evidence, staffing, personal preferences — is
deliberately not here; that lives in the operator's playbooks outside the repo. J5 guidance lives
under `docs/j5/` and in the files J5 owns outright, such as `AGENTS.md` and `README.md` (see
FORK.md); it never goes into upstream-owned files.

## Contributor rules — what governs the code

One line each, with the why.

- **No dead code ships without a reachable or named imminent consumer** (2026-08-31). Existence is
  not reachability: a hook with zero call sites is a maintenance trap, not a feature, and two
  authorized change maps once targeted exactly such a hook. Name the consumer or don't ship it.
- **J5 content lives only in files upstream does not ship and in the files
  [`FORK.md`](../../../FORK.md) says J5 owns outright (such as `AGENTS.md`).** Every edit to a file
  upstream ships is a permanent rebase-conflict tax against upstream; [Editing upstream
  files](editing-upstream-files.md) gives the shape of the seam. Changing what upstream's _product_
  does is a separate, larger question that the person decides
  ([J5 and upstream](../product/upstream.md)).
- **UI copy capitalization follows upstream's measured convention** (Jackson, 2026-09-01).
  Capitalization and copy style for labels, menus, and options are determined by measuring
  comparable upstream surfaces, never assumed — a codebase-consistency fact, not taste.

## `grep` silently returns nothing on large files — use `-a`

`grep` binary-detects the repo's largest source files and returns **zero matches without error**.
The canonical case is `apps/server/src/orchestration-v2/Orchestrator.ts` (~268 KB, ~7,300 lines):
a plain `grep` for a symbol that is definitely there prints nothing. A zero-match result on a file
that plausibly contains the term is indistinguishable from a true negative, so this produced a
confidently wrong "this mechanism does not exist" conclusion during the 2026-08-29 substrate
session.

**Do:** re-run with `grep -a` (or use the Grep tool) before concluding that something is absent
from a large file. Treat an empty result on a big file as suspect until `-a` confirms it.

## Format docs before committing, and keep lockfile churn out of docs PRs

CI runs `vp fmt --check`, and hand-written markdown almost always differs from the formatter's
output (it normalizes emphasis `*`→`_` and re-pads tables), so an unformatted docs commit fails CI.

**Do:** run `pnpm vp fmt` in the branch worktree before every docs commit. Then check the lockfile:
any `pnpm` invocation can annotate `pnpm-lock.yaml` with registry metadata (deprecation notes and
the like) — churn that does not belong in a docs-only PR. Restore it with
`git checkout origin/j5/main -- pnpm-lock.yaml` before committing.

One hook quirk: the pre-commit hook runs `vp fmt` over **staged** files, so a commit that stages
only a file the formatter ignores (a lockfile-only revert, for example) fails with "no target files."
For that case, and only that case, commit with `--no-verify`.

Also verify the shell's working directory before running these — across a long session the cwd can
silently reset to a different worktree between calls, and a formatter run lands in the wrong tree.
