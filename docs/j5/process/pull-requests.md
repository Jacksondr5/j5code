---
title: "Pull requests — the checklist explained"
kind: process
---

# Pull requests

Every PR uses the [PR template](../../../.github/pull_request_template.md). This page explains the checklist items that agents most often get wrong.

## The checklist, explained

- **One concern.** If the description needs the word "also", it's two PRs. Stacked PRs are fine when each one is a single concern and its description states the merge order. A stack is split only to make it easier to review, and it merges together, so judge its behavior as the code that lands: don't flag a behavior issue in one PR that a later PR in the same stack fixes. Requirements on each PR still apply to that PR, including the fork-case requirements below.
- **Tests cover the changed behavior.** A test that only mirrors the implementation, or renders a component to static markup, isn't coverage. Say plainly what isn't tested.
- **Screenshots for UI changes.** Before and after, for every UI change, with a short video for motion or interaction. There are no exceptions for "small" UI changes; small visual changes are the easiest to get subtly wrong.
- **Upstream impact is the fork check's output.** Each upstream-owned file that still differs from the pin beyond the display-name rebrand is listed by a case in `fork/cases/` ([FORK.md](../../../FORK.md#fork-cases) gives its fields) in the PR that makes the edit, and `vp run fork:check`, which `check:changed` and J5 CI run, fails when a required case is missing. Remove paths restored to the pin from case lists. The PR's Upstream impact section is the full output of `vp run fork:why` with no argument, including display-name-only rebrands and files restored to the pin. A PR that grows the fork surface (upstream files J5 modifies, or lines of J5's diff in them) says why and carries the `fork-surface-increase` label; one that shrinks it needs nothing.
- **Changes to upstream's product need a human decision.** If the PR changes what upstream's product does (see the zones in [J5 and upstream](../product/upstream.md)), link the decision and add or update the register entry. A case in `fork/cases/` records the code; it doesn't stand in for the decision.
- **Surfaces.** Walk the list in `AGENTS.md` and say in the PR which entries applied and which didn't.
