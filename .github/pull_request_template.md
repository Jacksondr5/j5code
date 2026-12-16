## Problem

<!-- One or two sentences: what was wrong or missing, and for whom. Link the tracking issue on this repository: "Closes #123". -->

## What changed

<!-- How you fixed it, and why this shape. Keep scope tight: one concern per PR. -->

## UI changes

<!-- If this PR changes UI, include clear before/after screenshots.
     Upload them as GitHub attachments (see the j5-live-test skill), never to a branch.
     Each image's alt text names its state and side:
     alt="Viewer search with no matches, after", not alt="After".
     If the change involves motion or interaction, include a short video.
     Delete this section if not applicable. -->

## Live testing

<!-- What was tested on a real server, from the tester's report (see the j5-live-test skill):
     the verdict; the commit tested, the head, and what changed between them and why it
     was or was not re-tested; what was not exercised live, and why;
     anything a person needs to test by hand, with exact steps.
     Delete this section if nothing in the PR can be live-tested. -->

## Upstream impact

<!-- Paste the output of `vp run fork:why` (no argument): the upstream files this branch
     touches, each one's cases, and the change in J5's diff from the pin.
     Delete this section if it lists no upstream files.
     If the fork surface grows, say why; the PR needs the `fork-surface-increase` label.
     If the PR changes what upstream's product does, link the human decision
     and the register entry in docs/j5/product/upstream.md. -->

## Checklist

- [ ] One concern: the description has no "also"
- [ ] Tests cover the changed behavior (backend changes ship with focused tests)
- [ ] UI changes: before/after screenshots above, and a video for motion or interaction
- [ ] Live testing: the section above says what ran live and what did not
- [ ] Upstream-owned files: each file that still differs from the pin beyond the display-name rebrand is listed by a case in `fork/cases/` in this PR, and `vp run fork:check` passes
- [ ] Upstream product: any change to what upstream's product does has a human decision linked above and a register entry in `docs/j5/product/upstream.md`
- [ ] Surfaces: entry points, clients, providers, contracts, reverse states, connection modes (see `AGENTS.md`)
- [ ] Docs: definitions under `docs/j5/product/` and user docs rewritten where this changes them

<!-- End with the model and harness that did the work. -->
