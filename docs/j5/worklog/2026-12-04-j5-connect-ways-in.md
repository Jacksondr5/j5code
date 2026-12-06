---
title: "J5 Connect's ways in (2026-12-04)"
kind: record
---

# J5 Connect's ways in (2026-12-04)

Reviewing pull requests for J5 Connect, most recently invitations (#1377), Jackson kept finding permutations nobody had written down. One was a page that knew who you were but asked you to sign in again. On 2026-12-04 he asked for every way into a server to be written down as a numbered scenario, with a decision chart, so that reviews and a scenario-numbered test suite (#1383) can name each case. The outcome is in [J5 Connect](../product/features/j5-connect.md), under Scenarios, and the rule for numbering scenarios is in [How the J5 docs are organized](../process/docs.md).

## Jackson's decisions

- **Signing in pairs the device you sign in on.** On a joined server, every device a person uses gets in the same way: their first and their next, the desktop app, a browser, a phone. A person signs in on as many devices as they like.
- **An invitation decides what your account becomes, and pairs nothing by itself.** Signing in with one skips the waiting room and makes the account the invited person, or a new person for an invitation for many, at the scope and level the Owner chose. Signing in pairs the device, as always.
- **Someone already on the server who opens an invitation sees at most a message** (read narrowly below). They are never sent through a sign-in that leads nowhere new. On a device that isn't paired with the server yet, it offers to sign them in as themselves.
- **Where the desktop app is installed, an invitation should open in it,** with the server and the invitation filled in, if that is easy.
- **Desktop first, then browser, then mobile,** in the charts and the scenarios.
- **Number scenarios only where permutations keep being revisited.** Otherwise every doc gets a new numbered thing.

## How they were read

The Eng Lead for J5 Connect read one decision narrowly the same day, and left the wider question to Jackson. "At most a message" was a reaction to the page that asked a known person to sign in again, not a decision about access. So an invitation for many still adds what it opens to someone already on the server ([People and access](../product/features/people-and-access.md) AC33, decided 2026-11-29/30; [J5 Connect](../product/features/j5-connect.md) AC107 for a sign-in and AC114 on a device already paired). Only a device already paired as you, opening an invitation that adds nothing, gets the message alone. Whether an invitation should add access to someone already on the server is left as an open question for Jackson, with AC33's answer as the recommendation.

The same reading covers a phone. An invitation opens in the phone's browser. When that browser isn't paired yet, it signs in and is paired. The mobile app then signs in with no invitation.

## The desktop app path

A survey of the code found that opening an invitation in the desktop app is not a small change. The app opens only pairing, new-thread and thread links. It would need a new kind of app link, a handler for it, invitation sign-ins that return to the app, and app-aware versions of the pages that follow an invitation sign-in, such as choosing a name, as the design had it then. So the definition writes the browser path for now (J5 Connect S5), and the app path went to the Eng Lead as a follow-up.

## Gaps found against the build

Writing the scenarios against the code turned up places where the build differs. They went to the Eng Lead, in the pull request, to become issues, and stay out of the definition. One permutation is a gap in the design rather than the build: once a server leaves its J5 Connect, a person whose devices all ended has neither an account nor a paired device to add one from, so after the server joins again an Owner can only let them in as a new person (J5 Connect S36).

## 2026-12-05: a clarity rewrite

Reading the pull request, Jackson found much of the definition hard to follow: several requirements packed into one compressed sentence, with pronouns pointing back across clauses. The whole definition was rewritten with one requirement per sentence, a named subject in each, and cases in short lists. Compound criteria were split, each keeping its old number for its first part, and the History line maps old numbers to new ones. No behavior changed. The rule went into [How the J5 docs are organized](../process/docs.md) so it holds for every definition.
