# Reviewing

The bar for code review in J5 Code. Council reviewers read it, and the lead decides findings by it. It applies the review rules in [`AGENTS.md`](AGENTS.md) and doesn't replace them.

## What blocks a merge

A finding blocks when it plausibly:

- breaks a user's normal use or their data;
- breaks documented behaviour: a definition in `docs/j5/product/`, or the issue's own acceptance;
- breaks a stated safety rule, such as the four ways to hurt yourself in `AGENTS.md`;
- regresses performance in the ways `AGENTS.md` names: too much data over websockets, animations that spike the GPU, lists that are hard to render.

Say in one line how it reaches a user. Correctness and edge cases alone aren't enough: a case that needs unlikely conditions, fails visibly and can be repaired doesn't block. "This errors visibly, which is fine" is a complete answer.

An old defect in code the change doesn't touch doesn't block. It's fixed in this PR if the fix is small and in a file the change already touches; otherwise it's filed.

**On screens the change touches, these also block:**

- a visual defect the change caused or worsened, in light or dark: misalignment, clipping, overlap, awkward wrapping, inconsistent spacing or type, low contrast;
- a departure from a design decision already made (the fix restores the decision, never a new design).

"It would look better if…" never blocks and is never built. List it as a design question for the human.

## Zones

Work out which zone each changed file is in, as `AGENTS.md` describes.

- **J5's domain.** Review it against this bar, the [J5 principles](docs/j5/product/principles.md) and the feature definitions.
- **An upstream file.** Ask only whether the edit could be smaller or live in a J5 file. Never ask for guards, null checks, retries, validation, refactors or tests there, and never ask for a J5 test to move into an upstream test file. A PR that shrinks the diff from the pin is good. [Editing upstream files](docs/j5/process/editing-upstream-files.md) sets the shape of a seam.
- **Upstream's product.** A change to what upstream does needs a human decision and a register entry, as [Pull requests](docs/j5/process/pull-requests.md) says. A problem with upstream's own design isn't J5's: it goes to the give-back list, not this PR.

## Scope

- **Rare cases.** Error out instead of building machinery. Don't ask for guards, retries, reconciliation sweeps or extra states for cases that are rare or nearly impossible. A tool that lets the person or an agent repair the problem beats the platform recovering on its own.
- **Upstream's behaviour.** Don't ask J5 to fix or guard upstream's behaviour reached through J5 without evidence that it hits J5. Check how often it really happens; the developer's live database can be read, read-only.
- **Threat model.** Security is important, but isn't over-indexed on. Auth, pairing and permission grants are in scope. Hardening against other local users, hostile environment variables or PID reuse is not.
- **Dev tooling** (`scripts/`, the dev runner, live-test and release scripts, dev-mode and maintainer-only features): only harm to the developer's live install, another dev server on the machine, or a published release blocks.
- **Polish.** Naming, style and "could be cleaner" don't block and aren't built.
- **Tests.** Ask for a missing test only when it would catch a real regression, at the lowest layer that fails on `j5/main`, as "Verifying" in `AGENTS.md` sets out. A visual bug's proof is a before/after capture, not a test: don't ask for a UI test when a capture already shows it.

## Deciding findings

The lead (the Council Lead, or the Eng Lead when no council runs) decides each finding:

- **Fix it in this PR:** every blocking finding, and any other real finding whose fix is small and stays in files the change already touches.
- **File a follow-up issue** on `Jacksondr5/j5code` when the fix has unsettled questions or is large, or for an old defect outside the files the change touches.
- **Drop** findings outside this bar, with one line why.

A finding that fails the rare-cases, threat-model, dev-tooling or polish bar is **dropped**, not downgraded to a small fix, however small the patch.

When no blocker is open, the lead checks trivial comment or PR-text fixes itself; they don't need another round.

Escalate to the Eng Lead for a UX or scope call. The PR description lists filed and dropped findings.

## Rounds

Review continues until no blocking finding is open. From round 2, a finding must be a defect in the fix diff or an earlier finding left unresolved. A dropped finding isn't raised again.

## What a finding contains

File and line, the file's zone, what's wrong, a concrete scenario (inputs or steps, then the bad outcome), how it reaches a user, how sure you are, and whether it blocks. Verify it against the code first. Say what you didn't look at.

## What a council brief carries

- Read `AGENTS.md` and this file.
- The issue and the definitions that cover the change.
- What the builder already knows or has accepted, so reviewers don't re-raise it.
- From round 2: each earlier finding and what was done with it.
