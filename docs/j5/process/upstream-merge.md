---
title: "Merging upstream"
kind: process
---

# Merging upstream

How J5 advances to a new upstream T3 Code. FORK.md holds the rules this depends on and the advance steps, `fork/cases/` the integration cases and temporary patches, and the [pin log](../worklog/upstream-pin-log.md) every pin J5 has taken. This page is the checklist that stops an advance from missing something. The agents doing it are capable; use judgment, not ceremony.

## Shape

- **One PR.** The advance and every fork adaptation it forces land together, however large. It carries no new behavior of its own: J5 work it doesn't force lands in its own PR.
- **Advance onto a release tag,** not a branch tip. When J5 needs an upstream commit no release has yet, advance onto a nightly tag that upstream CI passed instead, and record why in the pin log.
- **Freeze.** Record the fork head, the previous pin and the upstream SHA, and don't move the target mid-merge.
- **Start from earlier advances' leftovers.** Before any merge work, read the open issues in earlier advances' milestones and in "Missed upstream merge items". Take in the ones this advance makes due or possible, such as an issue that waits for "the next advance", and comment on the ones it fixes.
- **Follow-ups go in the advance's milestone.** Create a milestone named for the upstream version, such as "Upstream advance: T3 Code v0.1.3". Everything agreed but not done in the advance PR becomes an issue in it, filed when it is agreed, so the advance can be tracked and closed from one place.
- **Merge from the previous pin.** Use the merge-tree fallback in FORK.md ("Advancing"), with the previous pin as the merge base. Git's own merge base is older whenever the pin is not an ancestor of both `j5/main` and the candidate, as after the squashed v0.1.11 advance (#1205).
- **Land it as a merge commit** with upstream as a parent, never a squash or rebase. Either drops the link to upstream's history, and the next advance's merge base with it. Only an advance PR merges this way; every other PR is squash-merged. `j5/main`'s ruleset allows only squash until a maintainer adds `merge` to its allowed methods, keeping the required check, when the advance starts. If merge still isn't allowed when the PR is ready, ask the maintainer: never squash, and never bypass the ruleset.

## Review before building

- **Real content delta:** diff the pin against the candidate and read the diff, not only the commit log. Summarize what upstream added, especially anything touching J5 areas.
- **Check the watch lists against the delta.** Test each "Watch for" line in the [upstream convergence watchlist](../product/upstream-convergence.md) and each retirement condition in the [register of divergences](../product/upstream.md) against what upstream shipped. A hit, or a partial one, becomes a decision for the maintainer.
- **Literal conflicts**, then the **breaks that merge cleanly**, which cause most defects:
  - **J5-owned code** that imports or calls upstream APIs that changed (typecheck an approximate merge).
  - **New upstream lint rules.** Upstream's rules apply to J5 code too: lint `apps/*/src/j5` and `packages/*/src/j5` against the candidate's rules.
  - **New upstream files** that carry branding or `~/.t3` / `T3CODE_HOME` paths. BRANDING.md only lists files we already know.
  - **New or changed user-visible copy** that says "T3 Code" or a bare "T3" (divergence D25). Run `git grep -nE "T3 Code|\bT3\b" -- apps packages native` on the candidate, rebrand what a person or an agent reads, and leave what BRANDING.md lists as unchanged. Docs keep upstream's wording. A rebranded English string gets a new translation key, so regenerate the web, mobile and desktop catalogs (`vp run i18n:generate` in each app), then run `node scripts/j5/rekey-branded-translations.ts --ref <candidate> --fork-ref <the fork's pre-merge commit>` to carry upstream's and J5's translations to the new keys; it names any string it has no translation for.
  - **New upstream MCP tools.** Review each one and decide whether agents get it, and check J5's access declarations against upstream's changes to `McpToolAccess` (FORK.md case 2). Check that `tool_search` still finds only what its caller is offered.
  - **New upstream permissions.** If upstream adds a permission to a level, check whether anything J5 offers needs it. If something does, devices paired before the advance lack it until their next new session (People AC16), so renew them for it at that advance by ending their sessions for renewal, which key-bound devices now take silently. If nothing needs it, note that in the pin log.
  - **New upstream features that need T3 Connect,** which J5 hides (divergence D40).
  - **New ways to archive a thread**, which must run the archive preflight.
  - **Upstream behavior** that crosses a J5 policy, such as resume, Stop, settle, queues or delivery.
  - **Migrations:** run `node scripts/j5/check-upstream-migrations.ts --base <pin> --candidate <candidate>`. For a renumbering or insertion, first check whether upstream ships its own reconcile and use it. It also needs a reviewed manifest, the checker's `--allow-reviewed-bridge`, and a rehearsal on a `VACUUM INTO` copy of real data.
  - **Codex fixtures and generated protocol:** take upstream's files whole.
  - **Muse and Kiro fixtures:** take upstream's `muse_transcript.ndjson` and `kiro_transcript.ndjson` files, then change "running in T3 Code" to "running in J5 Code" and "T3 Code's files viewer" to "J5 Code's files viewer" in each, to match J5's runtime instructions (FORK.md, "Advancing"). Their replays compare that text; other providers' fixtures don't, and stay as upstream wrote them.
  - **Upstream's workflows.** List the workflow files upstream added or changed since the old pin (`git diff --name-status <pin> <candidate> -- .github/workflows`), and keep each as upstream wrote it. GitHub can disable a workflow only once an event has run it or its file is on `j5/main`, so a new file with a `push` or `pull_request` trigger runs once, with J5's secrets in reach, when the advance branch is pushed or its PR opens. Read each of those before pushing the branch, so you know what that run will do; then disable it with `gh workflow disable -R Jacksondr5/j5code <file>` and cancel the run. Disable a new file that nothing runs before the merge right after it. J5 CI fails while any of them is active and does not rerun on its own, so rerun its failed jobs afterwards, on the advance PR or on the merge commit's push run. Read each change and decide whether J5's own `j5-*` workflows should take it, and record the decisions in the advance PR.
  - **Upstream code J5 doesn't use.** When J5 drops, replaces or rebrands away the only caller of upstream code, leave that code as upstream wrote it and list it in the J5 ignores in `knip.jsonc` (FORK.md case 95). Deleting it, or adding `export` to it, makes another conflict in every advance.
- **Adopt new upstream features as shipped.** Recommend a divergence only when the feature breaks a J5 feature or a standing ruling, never as a precaution. When an upstream feature contradicts a J5 rule, relax the rule instead of adding a fork case.
- **Walk every case in `fork/cases/`.** For each temporary patch (a case with `upstream:`), decide keep, retire (upstream fixed it) or narrow, and delete each case whose `drop_when` has passed. `vp run fork:check` passes on the advance.
- **Walk the [register of divergences](../product/upstream.md).** For each entry, check whether upstream's change makes it unnecessary, harder to carry, or wrong. Bring any change to the maintainer; retiring a divergence is the default when upstream now does the job.
- **Port upstream's edits to the files J5 owns outright** (`AGENTS.md`, `README.md`, the PR template; see FORK.md) and to J5's standing agent instructions, `packages/provider-core/src/j5/orchestrationInstructions.ts` (FORK.md case 8). Keep J5's version and apply what fits. Upstream's changes to its own instruction text show up as a merge conflict in `packages/provider-core/src/server/orchestrationInstructions.ts`, where J5 deleted that text.
- **Rewrite** the [upstream convergence watchlist](../product/upstream-convergence.md) and check the give-back backlog (#276).
- **Brief the maintainer, then bring the decisions.** First, what J5 picks up: the upstream features and behavior changes a person or an agent would notice, in a few lines each, including those that need no decision. Then the decisions, one at a time with a recommendation: watch-list hits, divergences, and upstream behavior that crosses a J5 policy. Default to adopting upstream and adjusting later if it proves bad.
- **Propose highlights.** From the briefing, pick what deserves a [highlight](../product/features/highlights.md): a J5 feature the advance visibly changes, and upstream features worth introducing. Smaller upstream changes can share one roundup entry. Bring the candidates with the briefing; the agreed entries are committed in the advance PR.

## Build and verify

- Set `J5_UPSTREAM_T3_CODE_VERSION` to the release the pinned code will ship as (FORK.md case 59). For a pin on upstream `main` that is the version its nightlies carry, one patch above upstream's `package.json`, not the `package.json` version.
- Typecheck every package, including the root `scripts` project, to zero errors. Run the full suites for server, web, client-runtime, shared, contracts, mobile and desktop.
- Run `vp run knip:check` to zero findings; J5 CI fails on any. Then remove the J5 `ignoreFiles` and `ignoreIssues` blocks from `knip.jsonc` and run it again. What it reports is the set of entries still needed. Put those back and drop the rest, because knip runs with `--no-config-hints` and never flags a stale ignore.
- Rehearse migrations through the production startup path (`layerConfig`), including the `statev2.sqlite` copy. Check a second boot and J5 table integrity.
- The release executable embeds the Node that the root `package.json`'s `engines.node` names: `apps/server/vite.config.ts` reads it and refuses to build an executable on any other. J5's `.nvmrc`, which tests run on, names the same version, so the two no longer differ in `node:sqlite`. When upstream moves `engines.node`, move `.nvmrc` and the pinned versions in `.github/workflows/j5-release.yml` (its `setup-node` and `VP_NODE_VERSION` for the executable, and the version its database startup step checks) with it, and run the database startup tests on the new version (`vp test run src/j5/persistence src/persistence src/serverRuntimeState.test.ts` from `apps/server`).
- Rerecord the server shard weights (FORK.md case 65): `node apps/server/scripts/update-test-shard-weights.ts` runs the server suite once, serially, and rewrites `shardWeights.json`. Start it with the live server's variables unset, as for a dev server.
- **Live-test the advance** with the [j5-live-test](../../../.agents/skills/j5-live-test/SKILL.md) skill. The brief covers the upstream change the advance was taken for, and each upstream behavior change that crosses a J5 policy (see "Review before building"), or says why one is left out.
- **Never touch the live install.** Run service tests with `HOME` and `XDG_CONFIG_HOME` pointed at a temp directory, and check that the live units' hashes are unchanged afterwards. `~/.j5code/userdata` is read-only.
- Update FORK.md's pin lines, `fork/cases/`, the pin log, BRANDING.md, the register, the watchlist, and the user migration guide if install or data changes.

## After merge

- Cut the release and migrate machines per the user guide.
- Check that every follow-up the review agreed on is an issue in the advance's milestone.
