# J5 Code fork discipline

J5 Code is a public fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code). The visible GitHub fork relationship preserves upstream attribution. This file records how we keep local work easy to audit and carry across upstream history changes.

## Remotes

Every working clone uses these remotes:

```text
origin   https://github.com/Jacksondr5/j5code.git
upstream https://github.com/pingdotgg/t3code.git
```

Reproduce that setup with:

```sh
git clone https://github.com/Jacksondr5/j5code.git
cd j5code
git remote add upstream https://github.com/pingdotgg/t3code.git
git fetch --all --prune
git switch j5/main
# j5/main is the canonical fork branch; do not use fork-local main; upstream refs live under the upstream remote.
```

## Editing upstream files

J5-specific code belongs in new files or new packages. An edit to an upstream-owned file is the smallest seam that reaches J5 code, in the shape [Editing upstream files](docs/j5/process/editing-upstream-files.md) sets out: an import and a call, and an addition to an upstream list, registry or schema is one spread of a J5-owned list, never entries inserted one at a time. Don't refactor surrounding upstream code while adding a seam. Keep commits narrow so they can be cherry-picked onto a new upstream base.

A case records how J5 code is wired into upstream code. It is not permission to change what upstream's product does. If an edit changes upstream behavior a user or agent would notice, such as making a provider adapter do something new, suppressing an upstream control, or giving an upstream concept a different meaning, the person decides first, and the decision is recorded in the [register of divergences](docs/j5/product/upstream.md). Only then does the edit get a case. If a required change cannot fit this discipline, stop and review the exception before implementing it.

## Fork cases

Every edit J5 makes to an upstream-owned file is listed by a case in `fork/cases/`, in the same PR that makes it. A case is one small file: `<NNN>-<slug>.yml` for the numbered cases that code comments and the register cite as "FORK.md case N", and `<slug>.yml` for new ones. Case numbers 1–139 and 15b are used and never reused; the retired ones (4, 10–14, 15b, 16–18, 20, 27–30, 32, 36, 39, 46, 51, 54, 55, 61, 66, 89, 124 and 125) have no file.

```yaml
what: One sentence on what J5 needs from upstream's files here. # max 200 chars
seam: How the upstream file reaches J5 code. # max 200 chars
home: apps/web/src/j5/skills/ # where the J5 code lives
decision: D42 # register entry, or zone-2
issue: 1234 # J5 issue or PR, or none
drop_when: never # or a condition, or a J5 version
paths:
  - apps/web/src/components/CommandPalette.tsx
```

- No other fields: no dates, PR lists, line numbers, or description of J5's own code. The PR is the record.
- A temporary patch for an upstream defect J5 cannot wait on adds `upstream:` (the upstream PR or issue), and its `drop_when` names the upstream change that retires it. A migration shim or compatibility alias adds `shim: true`, and its `drop_when` names the J5 version that retires it. Neither may be `never`. A patch must not grow; at each advance compare it on its own, and keep the other J5 changes in the same file.
- A file whose only change is the display name (`T3 Code` to `J5 Code`, by the phrase table in `scripts/j5/rekey-branded-translations.ts`) needs no case. Identity edits (hosts, `J5CODE_*`, `~/.j5code`, the `j5` command, app IDs, icons) are listed by the branding case, homed at [`BRANDING.md`](BRANDING.md).

`vp run fork:check` checks the cases against `git diff <pin>`, and `vp run check:changed` and J5 CI run it. It fails when an upstream file J5 changes has no case, a case lists a path that equals the pin or is not upstream's, a case file breaks the shape above, or the branch grows the fork surface (upstream files J5 modifies, or lines of J5's diff in them) without the `fork-surface-increase` label. `vp run fork:why <path | directory | glob | keyword | case>` prints the cases that match, whole; with no argument it prints the branch's upstream impact, `fork:why pin` prints the pin, and `--json` prints an array for `jq`.

## Mobile seams

Mobile follows the same add-beside rule with a fixed seam set ([#337](https://github.com/Jacksondr5/j5code/issues/337), [#365](https://github.com/Jacksondr5/j5code/issues/365)).

- J5 mobile code lives under `apps/mobile/src/j5/`. Presentation and state that web also needs (A2A envelope parsing, notice and Crew formatting, Inbox ordering) live once under `packages/client-runtime/src/j5/`; neither client keeps its own copy.
- Upstream mobile files are edited only at these reserved seams, each an import plus one call into J5 code. A seam gets its case when it lands.

| Seam                | Upstream site                                                             | J5 behavior behind it                                                                                                          | In the tree                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Timeline delegate   | `features/threads/ThreadFeed.tsx` message rows                            | The A2A timeline's groups from the shared classifier, `packages/client-runtime/src/j5/userMessagePresentation.ts` (web case 7) | Landed: case 97.                                                                                                                        |
| Queue-row formatter | `features/threads/ThreadQueueControl.tsx`                                 | The sender line and the letter's first line for queued deliveries (web case 24)                                                | Landed: case 97.                                                                                                                        |
| Thread-row identity | `features/threads/thread-list-v2-items.tsx`                               | Crew membership (web case 23)                                                                                                  | Not landed. The row mounts only the persona's `AgentIdentityChip`, at upstream's title inset.                                           |
| Route registration  | `Stack.tsx` and the settings row targets                                  | J5 screens such as Inbox, Fleet and Artifacts                                                                                  | Landed for Artifacts (case 98) and the Inbox (case 101): `Stack.tsx` spreads `j5ThreadRoutes` and `j5InboxRoutes`. Fleet is not landed. |
| Link resolver       | the thread feed's markdown link press (`features/threads/ThreadFeed.tsx`) | `artifacts/…` links open the artifact instead of a workspace file                                                              | Landed (case 98).                                                                                                                       |

- Any other edit to an upstream mobile file needs its own case, as on web.
- `apps/mobile/src/j5/upstreamSeams.test.ts` lists every J5 edit to an upstream mobile file and fails when a file stops reaching the J5 code, so a rebase that drops one fails CI instead of silently removing J5 behavior. A reserved seam joins that list when it lands.
- J5 mobile files import upstream's design-system components from `components/ui/` (`AppText`, `AppSymbol`, `AndroidScreenHeader`, and `Menu`, which replaced `ControlPillMenu` at the 2026-10-17 advance). When upstream moves them, the typecheck finds the J5 imports; no seam is involved.
- J5 adds no platform native code (Swift, Kotlin, or native modules); that is upstream's territory. The only native-side J5 edits are identity values listed in `BRANDING.md` and asset swaps such as icons. Those change the Expo fingerprint, so the app only gets them through a new native build; batch them and keep them out of feature PRs. A J5 feature that seems to need native code needs a ruling first, and the change should be offered upstream.

## J5-owned files that upstream also ships

These files exist upstream, but J5 owns its copy outright: `AGENTS.md`, `README.md`, `apps/server/README.md` and `.github/pull_request_template.md` (the `j5-owned-copies` case). On an upstream advance, keep J5's version, then read upstream's changes to the file and port whatever applies. `CLAUDE.md` stays upstream's (`@AGENTS.md`), and imports J5's `AGENTS.md` through it. Upstream's root `SECURITY.md` and `.github/SECURITY.md` are deleted, and the line in upstream's `AGENTS.md` about them is not ported (`BRANDING.md`).

## Fork-owned migration lane

J5 schema migrations use a J5-owned migrator, tracking table, and migration-id space. Never register
a J5 migration in upstream's `apps/server/src/persistence/Migrations.ts`: after an upstream advance,
a previously recorded J5 id could cause a new upstream migration with the same or lower id to be
silently skipped. Keep the lanes independent and retain only the small startup call that runs J5
migrations after upstream migrations.

## Pin and upstream advance runbook

Current pin: `59651c1761f6c63e9b6056839067066968e6a406`, upstream's stable release tag `v0.1.11` on `main` (released 2026-11-19, frozen 2026-11-22). The previous pin was `322f6544dfad0a3c8a0c8cbecf2c7f7874b14268`, upstream's stable release tag `v0.1.7`.

Released pin: `59651c1761f6c63e9b6056839067066968e6a406`, from `main` (in J5 Code 0.0.55, frozen 2026-11-22).

The released pin is the one the latest stable release is built on, and it is what j5.codes shows. It changes in the pull request that brings a stable release's version bump into `j5/main`, never in the advance itself.

Since the 2026-10-08 pin, `j5/main` descends from upstream `main`, which upstream does not rewrite; the 2026-10-17, 2026-10-24 and 2026-11-07 advances were ordinary merges. The 2026-11-22 advance was built as one but landed as a squash (#1205), so its pin, `59651c1761`, is not an ancestor of `j5/main` (#1460). The 2026-09-24 pin (`67a2be0fdb`) is not an ancestor of the 2026-10-08 one, because upstream merged V2 into `main` as a squash (pingdotgg/t3code#2829).

Every advance follows [Merging upstream](docs/j5/process/upstream-merge.md) and rewrites the [upstream convergence watchlist](docs/j5/product/upstream-convergence.md).

The pin log, every pin J5 has taken and what each advance decided, is in [docs/j5/worklog/upstream-pin-log.md](docs/j5/worklog/upstream-pin-log.md).

### Advancing

1. Review monthly for a deliberate advance onto an upstream release tag, not an unrecorded branch tip. Two advances took something else, each for a recorded reason: the 2026-10-08 advance took the `main` tip because no stable upstream release contained V2 yet (upstream's v0.0.45 predates the merge), and the 2026-10-17 advance took the nightly tag `v0.1.1-nightly.20261017.3238` because J5's multiplayer work needed an upstream change (pingdotgg/t3code#20432) that no stable release contained. Take a nightly tag only when J5 needs something no release has. The 2026-10-24 advance was prepared on a nightly while upstream's v0.1.3 was still to ship, then merged forward to the `v0.1.3` release tag, which is its pin. Preserve published `j5/main` ancestry; do not rebase or force-push it.
2. Review upstream's release notes and the complete old-pin-to-new-tag diff. Re-check every case with `upstream:` against that diff and delete the ones whose fix landed, and delete every case whose `drop_when` names a J5 version that has shipped.
3. Merge the tag with the previous pin as the merge base (the merge-tree paragraph below), and land it as a merge commit with upstream as a parent, never a squash or rebase. The advance carries no new behavior of its own.
4. Re-run the J5 build, test baseline, and packaging checks before updating `j5/main`.
5. In the same commit as every advance, update the SHA and date in this file and set `J5_UPSTREAM_T3_CODE_VERSION` to the release the pinned code will ship as (case 59).

When the previous pin is not an ancestor of both the fork and the candidate, as after a squashed advance here or upstream, git's own merge base is wrong. Resolve `git merge-tree --write-tree --merge-base=<pin> <upstream> <fork>` on a branch started at the upstream SHA, then join it to the fork head with a two-parent merge whose tree equals the reviewed candidate. The 2026-09-24 and 2026-10-08 advances were built that way.

Before every pin advance, run `node scripts/j5/check-upstream-migrations.ts --base <old-pin> --candidate <candidate>`. Renumbering, removed/changed implementations and additions below the recorded high-water mark require explicit mapping and a disposable upgrade proof. `--allow-reviewed-bridge` recognizes only the reviewed transitions recorded in J5's five manifests (pin `67a2be0fdb` → upstream `29980a3140`, `reviewed-v2-reconcile.v1.json`; `29980a3140` → `70d60e03a7`, `reviewed-v0.1.1-nightly.20261017.3238.v1.json`; `70d60e03a7` → `d2c440312e`, `reviewed-v0.1.3.v1.json`; `d2c440312e` → `322f6544df`, `reviewed-v0.1.7.v1.json`; and `322f6544df` → `59651c1761`, `reviewed-v0.1.11.v1.json`; case 31); the candidate must be a reviewed upstream commit or descend from it with an identical migration manifest and audited dependencies. It does not approve an arbitrary rewrite or replace database verification. Never insert high J5 IDs into upstream's migration tracker. Snapshot live SQLite read-only with a consistent backup, rehearse on a disposable copy, and retain the baseline for recovery. The server database is `userdata/statev2.sqlite`, copied once from `state.sqlite` on the first V2 start. That copy is a one-way cutover: stop writers, snapshot first, and never run old and new binaries against the two files.

On every advance, grep the files upstream added since the old pin, not only `BRANDING.md`'s known audit sites, for `t3code`, `T3 Code`, `.t3`, `T3CODE_HOME`, `pingdotgg`, `t3.codes/install` and `npx t3`, and classify each hit against `BRANDING.md` (identity site or user-visible copy to rebrand, or deliberately unchanged internal). Likewise disable every new upstream workflow with `gh workflow disable -R Jacksondr5/j5code`, leaving its file as upstream wrote it; J5 CI fails while one is active.

Upstream's lint rules apply to J5 code, `t3code/no-low-value-comments` included. Upstream compiles the web files listed in `apps/web/reactCompiledFiles.ts` with the React Compiler, and its strict rules apply to J5 lines in those files: J5 code there is plain functions and values, with `useStableCallback` where a callback is passed down and no `useMemo` or `useCallback`. At the 2026-10-17 advance that covered J5's lines in `ChatView.tsx`, `ChatComposer.tsx`, `MessagesTimeline.tsx`, `Sidebar.tsx` and `CommandPalette.tsx`, where case 42's clone-lookup reset became the stable callback `abandonCloneLookup`.

The Muse and Kiro replay fixtures carry two D25 substitutions. The Muse replay compares outbound frames exactly, and J5's runtime instructions (`packages/provider-core/src/server/runtimeInstructions.ts`) say "running in J5 Code through the Muse Code harness" and "J5 Code's files viewer". So the eight `muse_transcript.ndjson` files under `apps/server/src/orchestration-v2/testkit/fixtures` (`multi_turn`, `muse_permission`, `muse_subagent_approval`, `muse_subagent_interrupt`, `muse_workflow`, `simple`, `subagent_v2`, `turn_interrupt`) have "running in T3 Code" changed to "running in J5 Code" and "T3 Code's files viewer" changed to "J5 Code's files viewer". Since v0.1.7 the Kiro replay compares the same text, so the two `kiro_transcript.ndjson` files that carry it (`kiro_model_switch`, `kiro_unknown_model`) get the same substitutions; upstream deleted the third, `provider_thread_resume`, at v0.1.11. Other providers' replays don't compare it, and their fixtures stay upstream's. At each advance take upstream's transcripts, new ones included, and reapply both substitutions. (Until v0.1.3 the second substitution was "T3 Code wakes you"; upstream's shorter runtime text dropped that sentence.) Since v0.1.11 the Codex replay of `delegated_task_status` (`codex_transcript.ndjson`) records upstream's sender note (case 130), so its three frames carry the rebranded note, "J5 Code: the agent in J5 thread"; reapply that too.

Since v0.1.11 upstream's web, mobile and desktop are translated, and gt-i18n keys each string by its English text, so every string J5 rebrands (register D25) gets a new key with no translation. After `vp run i18n:generate`, run `node scripts/j5/rekey-branded-translations.ts` (Jackson's decision A2 of 2026-11-22): for each locale of `apps/web`, `apps/mobile` and `apps/desktop` it keeps the translation of every unchanged key, then takes upstream's translation by key, then the fork's translation of the same English (only when every fork key with that English agrees on it), then upstream's translation of the old key with T3 swapped for J5 (T3 Connect, T3 Chat and `T3CODE_` names kept), and drops keys `en.json` no longer has. It reads upstream's catalogs at the tag `v<J5_UPSTREAM_T3_CODE_VERSION>` (case 59), or at `--ref`, and the fork's at `HEAD`, or at `--fork-ref`; at an advance, pass the fork's pre-merge commit, since once the merge is committed with upstream's catalogs taken, `HEAD` holds upstream's. Matching J5's own strings by English keeps them through an upstream re-keying, such as General Translation v12's (pingdotgg/t3code#46460); a fork from before v12 has its ICU strings converted to v12's message trees with GT's own `icuToMessage`, so a migrated call site keeps its translation only if it keeps the ICU string's variable names and branches. A sentence J5 rewrote beyond the brand (such as "Run J5 Code's installer if `j5` is missing" for upstream's `npx t3@latest` line) carries over through `scripts/j5/rekey-branded-translations.phrases.json`, which holds upstream's and J5's wording for the English and for each locale. The script ends with a "Left in English" report naming each string and the locales it stays English in: J5's own copy, a string the fork translated two ways for two contexts (translate it by hand), or one that needs a rewrite added there. A locale the fork has no catalog for, such as a language upstream just added, is one line with its count. A string with no upstream translation at all fails the run. Take upstream's catalogs in a conflict and rerun both; never merge a catalog by hand. `scripts/j5/rekey-branded-translations.test.ts` covers the matching and the swap.

## J5 CI and packaging

Fork-owned workflows use the Node version in `.nvmrc` (26.13.1 since the 2026-11-22 advance, the exact version upstream's `engines` names; upstream removed its own `.nvmrc` then, and J5 keeps one for its workflows and `fnm`), pnpm `12.14.0`, the frozen pnpm lockfile, and
the repo-local Vite Plus binary. `J5 CI` is the gate for every PR, whatever its base branch, and for pushes to `j5/main` and the release and preview branches. `J5 CI` runs the web suite on its own runners in three shards (`Test Web 1` to `Test Web 3`), one more than upstream's `test_web`, since one Chromium for the whole suite ran out of memory at v0.1.11 and two shards still lost a shard's Chromium partway through ([#1248](https://github.com/Jacksondr5/j5code/issues/1248)), and installs headless Chromium in the server shards for upstream's preview browser tests. Upstream's vendored tree under `.repos` carries two gitlinks with no `.gitmodules`, which make `actions/checkout`'s credential cleanup fail; every J5 job that checks out the repository drops them from its disposable index in a last step, and no J5 checkout sets `persist-credentials: false`, because that runs the cleanup inside the checkout step. In `J5 Release` that leaves the token in the checkout until the job ends: the one job with a write token (`release`) runs no repository code, and the jobs that install and build hold a read-only token. `J5 Mobile CI` runs upstream's mobile native static analysis and an iOS simulator Debug build on macOS, each only when its native inputs change; both are advisory and outside the required check. `J5 Release` publishes CLI archives (darwin-arm64, linux-x64), SHA256SUMS, install.sh and the signed desktop build to GitHub Releases (case 40), as the latest release for a stable version and as a pre-release that is never latest for a `-preview.<date>.<n>` or `-nightly.<date>.<n>` version (procedure in `docs/j5/runbooks/macos-packaging.md`); npm publishing is retired. `J5 Nightly` (manual dispatch on `j5/main`; issue #507) takes the committed version as the nightly's `x.y.z` when it is newer than the latest stable release, and otherwise the patch after the newer of the two, with J5's `scripts/j5/nightly-version.ts` in place of upstream's `scripts/resolve-nightly-release.ts` (which always adds a patch), and calls `J5 Release` with that commit and version. `J5 Stable` (manual dispatch on `j5/main`, or a dry run into a draft from any branch) promotes a published nightly: it calls `J5 Release` with the nightly's commit and its version without the `-nightly.*` suffix, then pushes `j5/release-<version>` with the manifest bump and the `Released pin:` line, for a pull request; a push by `GITHUB_TOKEN` starts no `J5 CI` run, so the pull request's CI gates the bump. The two share the `j5-publish` concurrency group. Called that way, `J5 Release` stamps the version with upstream's `scripts/update-release-package-versions.ts` during the build instead of reading committed manifests and builds the desktop app in the same run; a nightly's app is checked as `J5 Code (Nightly).app`, and its release must carry `nightly-mac.yml` and no `latest-mac.yml`. Run by hand, `J5 Release` publishes only a preview. No upstream script or workflow is edited for this. `J5 Nightly` has no schedule yet; upstream's `.github/scripts/check-nightly-release.cjs` is the gate to add with one. The CLI archive job runs the database startup tests and the one-owner lock test (`apps/server/src/serverRuntimeState.test.ts`) on the Node the executable embeds, 26.13.1, which upstream's build takes from `engines` in place of a pinned `SEA_NODE_VERSION`; it is `.nvmrc`'s version too, and `j5-release.yml` and `j5-windows-build.yml` pin the same. The job sets up that Node around `build-exe` (Node single-executables need `--build-sea`), runs every repo script through `pnpm exec` so the repo-local `vp` is on PATH, and applies production web icons before packing.

Upstream's workflow files equal upstream's and are disabled in the repository's Actions settings, so none of them runs or publishes from the fork. `J5 CI`'s `Only J5 workflows are active` job (`scripts/j5/check-workflow-state.ts`) fails while a workflow outside `j5-*` is active and not on the script's allowlist; disable it with `gh workflow disable -R Jacksondr5/j5code <file>`.

See [`docs/j5/runbooks/macos-packaging.md`](docs/j5/runbooks/macos-packaging.md) for the local build, signature
verification, install, Gatekeeper approval, and workflow runbook.
