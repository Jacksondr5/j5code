---
name: j5-whats-new
description: Load it before making or changing a "What's new" page on J5 Code's marketing site (apps/j5-marketing, whats-new/<version>) or the in-app highlight that links to one. Jackson's decisions for these pages, on how they show the app, what a reader can do, what they say, and how they reach him.
---

# What's new pages

These are Jackson's decisions for the release pages at
`apps/j5-marketing/src/pages/whats-new/`. They are his calls, not general design
advice. A departure from one blocks a page. Where one says "for now", ask him
before you change it.

## Show the app

- **Rebuild J5's UI as live HTML and CSS, measured from the real components and
  tokens.** Use a screenshot only where a rebuild would mislead, such as a
  native mobile screen, and say which on the PR.
- **Measure a piece from the tag of the release the page describes,** not from
  today's app.
- **Use motion, but nothing that repaints continuously,** and respect
  `prefers-reduced-motion`. With reduced motion, leave no empty space where a
  control that only motion needs would sit.
- **Use light-mode imagery.**
- **No real data.** Every name, project, file and message on a page is
  invented.
- **The pages load the app's font.**

## What a reader can do

- **A control that looks clickable works.**
- **Ring what the reader is meant to click,** until they have used it.
- **Anything the reader does can be undone** ("Start over").
- **A list the page draws open closes after a choice, as the app's does.** Its
  trigger opens it again.
- **How a page behaves with JavaScript off does not matter.** Do not build for
  it, and tell reviewers it is out of scope.

## What a page says

- **Don't advertise a feature that is only mostly done.** Leave it out until it
  is complete, then put it in that stable release's notes.
- **An in-app highlight's "Learn more" opens the page at the section the
  highlight leads with.**

## How it looks

- **Stay in the site's paper-boat style:** the sea hero with the fleet, then
  chart-paper sections, as the 0.0.53 page has them.
- **Small text never sits on the chart-paper grid.** It lies on a plain sheet,
  anywhere that happens. This is "for now": he wants to work out a better
  design.
- **A boat rests on the water,** not above it.
- **Windows shown side by side are the same height.**
- **A hyphenated word such as "re-run" stays on one line.**

## Before his first look

- **Load `frontend-design` and follow it.**
- **Run a `council` on the design before his first look.** A defect or a
  departure from one of these decisions blocks. A design opinion is not built:
  it goes to him as a question.

## Getting his decision

- **He approves each page before it merges.**
- **Show him UI as inline images, GitHub attachments, next to the question.**
  Never send him "run a dev server" or a path on disk.
- **He judges a page from the captures on its PR.** A full-page capture never
  scrolls, and the pages load their images lazily, so load every image before
  you take one. He read the empty frames in one as images missing from the
  page.
