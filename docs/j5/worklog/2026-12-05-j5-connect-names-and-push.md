---
title: "J5 Connect: names, links and push (2026-12-05)"
kind: record
---

# J5 Connect: names, links and push (2026-12-05)

Jackson reviewed the pull request that numbered J5 Connect's ways in, as far as the acceptance criteria, and left six comments. He and the Eng Lead for J5 Connect settled them the same day. The outcome is in [J5 Connect](../product/features/j5-connect.md), [People and access](../product/features/people-and-access.md), the [glossary](../product/glossary.md) and a new [Push](../product/features/push.md) definition.

## Names come from J5 Connect

Jackson noticed that J5 Connect gave no name, so each server kept its own and Owners had to manage them. He wanted J5 Connect to act as the identity provider, so that a server stops managing something J5 Connect already holds.

The decisions:

- A person with an account shows the name their J5 Connect gives. The name refreshes at each confirmation, so a rename at the identity provider reaches the server. When the account gives no name, the name is the local part of the account's verified email.
- While a person has an account, nobody renames them in J5, not even the person. Jackson chose no self-override.
- Two people may share a name. Wherever a name could be ambiguous, agents included, the name is shown with the account's email or username beside it.
- An invitation for one person no longer names anyone. It carries an optional label so the Owner remembers who it's for, and the step for choosing a name goes.
- An Owner letting someone in picks only the scope and level.
- People with no account keep a local name: the first owner on a server with no J5 Connect, and people from before the server joined who haven't added a sign-in. Once they add one, the account's name takes over.

## The rest

- **A glossary.** Jackson asked whether terms like "person" and "account" needed one, and wondered whether "person" should be "user". The terms went into the main glossary. "Person" stays for now; renaming it would be its own piece of work.
- **Joining ends links for people.** The decision was already in the definitions, but spread thin. Jackson wanted it stated once, plainly, so that pairing links for other people don't creep back. It now has its own Definition paragraph and a criterion that a test can check.
- **The waiting-room sentence** still read compressed, and was split.
- **Retiring "add a sign-in to yourself".** Jackson asked how J5 will know when servers have moved their people. Usage data already counts, once a day, how many of a server's people have an account. Usage data is on by default, so that count arrives unless a server turns usage data off. The count goes when the feature does.
- **Push.** Jackson pointed out that push was decided alongside J5 Connect but isn't part of it. It moved to a definition of its own, and J5 Connect keeps one line saying push doesn't need it.
