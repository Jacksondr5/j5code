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

## The names questions, decided

The names change raised eight questions. Jackson decided all of them the same day.

- **`j5 pair`** chooses a person with an account by `--email`, and only by email. `--person <name>` stays for people with no account. When a `--person` name matches more than one person, the command refuses and lists them.
- **Losing an account.** Someone whose sign-in is removed, or whose server leaves its J5 Connect, keeps the last name the J5 Connect gave, as a local name. Duplicates stay allowed.
- **No clean-up.** The server shows an account's name exactly as the J5 Connect sends it, with no normalizing, trimming or length cap. It can be optimized later if needed.
- **Names aren't unique, and that is the root fix.** It replaced the earlier idea of showing an email or username beside an ambiguous name.
  - Every person is keyed by the id the server makes, and an account links to it by issuer and subject. A name is never a key.
  - People see a full name and an avatar. When the J5 Connect supplies no picture, the avatar is generated from the initials on a colour derived from the person id. The person card shows the account's email. Text-only places, such as push notifications, show the name alone.
  - Agents get a name with the person id whenever that name has ever been shared by two people on the server, never the email, and address people by person id.
- **Name refresh.** A name refreshes at every confirmation of the account, because each verified ID token the server receives carries it. So a name change reaches the server at the next successful check, normally within the hour, or at the next sign-in. The server makes no separate name sync.
- **No separate refusal of a rename.** J5 simply offers no rename for a person with an account.
- **The label is private.** Only Owners see an invitation's label. The invited person never does.

Jackson then settled the two questions left over. Names refresh at every confirmation, the hourly check included, since each check already receives a verified ID token. And the uniqueness of a typed local name went too: AC44 was retired, so any local name may match another person's.

## The evening review

Jackson read the next version that evening and decided the rest.

- **An existing person can't use an invitation.** When someone already on the server opens or uses an invitation, the page says they're already on the server, and as whom, with a way to open it, and to ask an Owner to change their access. Nothing is added. An unused invitation for one person stays unused. An Owner changes someone's access by changing it, never with a link. This reversed the reading of 2026-12-04 that kept an invitation for many adding access to an existing person, and with it the one-button upgrade on a paired device.
- **A server joined to no J5 Connect** lets in no one but its Owners' own devices and, until adding a sign-in to yourself retires, the devices people already have. Jackson didn't want "no one new" to read as a permanent way to run.
- **Used and ended invitations** show the same kind of page. Neither offers a sign-in, and each says which it is.
- **The gateway address** is a random `<adjective>-<noun>` name from fixed word lists, picked again when taken. The Owner doesn't choose it.
- **The waiting page** in the desktop app's sign-in hands back to the app by itself. Jackson had asked whether a person must go back to the J5 Connect page and press a button. They don't. If they close the page, they sign in again once let in, and that sign-in goes straight through.
- **Names refresh** at the next successful check, normally within the hour, since a check that gets no answer brings no new name.

The Eng Lead settled the last three points the same night. An unjoined server used only by its Owners is a normal, permanent way to run. Only the devices left from old links are temporary. A sign-in still pairs the device it happens on. And a person with an account is named by the account's name, then the local part of its verified email, then its username. An account with none of the three is refused at sign-in, and a refresh with none of them keeps the name the person has.

## A council's review (2026-12-06)

A council (Opus, Sol and Neon) read the pull request, and Jackson approved its fixes. He made one new decision. Someone already on the server with no sign-in, who uses an invitation, becomes a second person, since the server can't tell the two apart. Such a person adds a sign-in first. If a duplicate is made anyway, an Owner removes it. This holds only while servers move their people onto J5 Connect. He also approved two smaller behaviours: deleting what an invitation opens ends the invitation, and an Owner chooses the level on the row of a person who holds none. The rest made the definitions agree with themselves: the waiting page, leaving at startup, `j5 pair`, the gateway, and the cross-references.
