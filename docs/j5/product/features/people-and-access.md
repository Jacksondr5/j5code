---
title: "People and access"
kind: definition
---

# People and access

## Problem

Sharing agents between people starts with the server knowing who is connected, what each of them can see, and what each of them can do ([problems](../problems.md): Shared server; [use cases](../use-cases.md): L2 support). Upstream's model is a device with permissions over the whole server: it has no person, and no access narrower than everything. Sharing also has to be easy enough to do casually, or people relay agent output to each other instead.

## Definition

**People and access** says who a person on a server is, which of the server's work they reach, what they can do there, and how they got in. [Shared conversations](shared-conversations.md) says what happens once more than one person can write to an agent.

### Principles

These principles govern every decision about people and access, and are cited by name like those in [the principles](../principles.md).

**Sharing is trust, not containment.**

- **Rule:** J5 promises nothing about what a person who can write is able to do. The one promise it enforces is View: a Viewer reads their scope and nothing else. A restriction on a writer that an agent or a terminal can route around is, at most, a control the product does not offer; the server does not enforce it.
- **Stands on:** anyone who can prompt an agent or use a terminal can do anything the server can, including escalating their own access; belief 3.
- **Jurisdiction:** any proposal to restrict what a person who can write may do.
- **Cases:** one write level; a local name is not confirmed before a person may write; a person with a local name renames themselves.

**Inviting is easy, and access changes in place.**

- **Rule:** once a server has joined a J5 Connect, bringing someone in takes one invitation, and making several is as easy as making one. Nobody is sent a code for each device: a person signs in. What a person reaches grows, shrinks and changes without a new invitation or pairing again.
- **Stands on:** sharing is how most people will first meet the product, and it starts once the server has joined a J5 Connect, a step an Owner takes once; access to a server evolves over time.
- **Jurisdiction:** invitations, joining, and changes to what a person reaches.
- **Cases:** one kind of invitation; coverage is live; a level changes without the person pairing by hand; a person's next device signs in.

**For now**, while this feature is new, two more principles break ties. They are expected to go as it matures.

**UX, then simplicity, then security, then edge cases.**

- **Rule:** a conflict between these is settled in that order. Simplicity includes maintainability and testability.
- **Stands on:** beliefs 3 and 5; [simple tools at the frontier](../principles.md#simple-tools-at-the-frontier) and [repair beats edge-case machinery](../principles.md#repair-beats-edge-case-machinery).
- **Jurisdiction:** any trade-off in this area.
- **Cases:** artifacts are seen at project scope rather than recorded per thread; a mis-paired device is ended and paired again rather than moved. One exception is decided: for several people, knowing who someone is comes before ease, so sharing needs a J5 Connect and links for people are retired, because a link proves nothing about who opens it and outlives the job of whoever holds it (Jackson, 2026-11-28; [J5 Connect](j5-connect.md)).

**Turn it off or open it up.**

- **Rule:** a feature that cannot be made to work simply for several people is either withheld at the scopes where it is hard, or open to everyone who reaches the scope where it is easy. It does not get a special restricted version.
- **Stands on:** the same as the previous principle.
- **Jurisdiction:** which surfaces each scope shows.
- **Cases:** home scopes; files and terminals are not part of View at any scope.

### Three layers

Access has three layers, and each answers one question.

| Layer                  | Answers               | Owned by                                                   |
| ---------------------- | --------------------- | ---------------------------------------------------------- |
| **Device permissions** | What may a device do? | Upstream: its permissions on each paired device, unchanged |
| **Person**             | Who is this device?   | J5: a person, attached to each device's session            |
| **Reach**              | Where may they do it? | J5: the person's scope and level                           |

Each level maps onto upstream's permissions in one place, so when upstream reshapes them, that mapping changes and the model does not. A device holds its person's level's permissions and never more, and J5 never hands upstream more than a device holds. Upstream fixes a device's permissions when it pairs, so when a person's level changes, each of their devices is given a new session with the new permissions in place of the old one, and reconnects; a permission upstream adds to a level reaches a device with its next new session: a change of its person's level, or pairing again. Where a person holds different levels at different scopes, their devices hold the highest, and the server holds each scope to the level the person has there.

### People and devices

A **person** has a name, a level at one or more scopes, and devices. Every device paired with the server belongs to exactly one person. A person's id is stable and does not depend on how they signed in. A person with an account is named by the account. A person with no account has a local name ([Names](#names)).

Who a person is comes from one of two places. On a server with one person, it is the first owner's own pairing. Everyone else is known by an **account**: who the server's [J5 Connect](j5-connect.md) says they are, known by that J5 Connect and the id it gives them, never by a name or an email. Each person has at most one account, and each account belongs to at most one person. Signing in never makes a person: an Owner invites someone, or lets in an account that is waiting as a new person. For now, while servers move their people onto J5 Connect, someone already on the server adds a sign-in to themselves from a device they already use; no Owner matches an account to them ([J5 Connect](j5-connect.md)). Removing a person's sign-in, or adding one, changes how they sign in, never who they are, which is why the person id stays apart from the account.

The **first owner** is the person the server's own machine belongs to. The desktop app on that machine, the link a server prints when it starts, and any link made on that machine with no person, pair a device as the first owner. That pairing is how every server starts, with or without a J5 Connect, and how an Owner gets back in when sign-in can't help. The Owner who joins the server to a J5 Connect by signing in gains an account there. A device paired without a sign-in, from the server's machine or from an Owner's Connections settings, is not tied to one, so leaving a J5 Connect doesn't end it; removing its person or ending it does. A suspension of its person refuses it with every other device of theirs, except a device the first owner paired from the server's own machine, which is never suspended, so the machine is always a way back in ([J5 Connect](j5-connect.md)). A suspended person's device still shows the invitation page ([J5 Connect](j5-connect.md) AC58).

### Scopes and levels

A person's access is a level at a scope. A **scope** is the server, a project, or a thread. A thread's scope is the thread and the agents beneath it: the Subagents and delegates it ran, its side chats (whoever started them), the Peer Agents placed under it and their Crew seats, at any depth and in any project. It does not include the thread above it, agents it only exchanged messages with, or a fork of it other than a side chat. A scope covers what is in it now: a thread started in a project, an agent spawned beneath a thread, or a project added to the server appears for everyone whose scope covers it.

There are three **levels**:

- **Viewer** reads what their scope shows.
- **Collaborator** does everything a person can do within their scope except configure the server or share it, and, for now, archive or delete a thread, though they may delete a side chat of a thread they can write to: writes to agents, answers their prompts, steers and stops them, edits a Crew's seats, uses terminals, files, git and previews.
- **Owner**, at server scope only, also configures the server and shares it. A server can have several Owners.

A person can hold different levels at different scopes; where two cover the same thing, the higher applies.

### What each scope shows

Upstream is built for one person who sees everything, and each of its surfaces would need its own work to be cut down to a project or a thread, and more again to be made read-only. Making every surface work at every scope and level would be a maintenance burden out of all proportion to its use. So everything a person sees has a **home scope**: the smallest scope it can be cut down to cheaply. A person's scope shows everything whose home scope is at or inside it, and a surface that is hard to narrow is shown only to people whose scope is wide enough.

| Home scope  | What it adds                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Thread**  | The conversation and the agents beneath it, its diffs, its preview tabs, the pages its tools published, and the scheduled tasks bound to it |
| **Project** | The project's artifacts, the skills in its workspace, and its other scheduled tasks                                                         |
| **Server**  | The Fleet page, Personas, and the skills installed for the server's providers                                                               |

Playbooks are the server's, and are not cut down to a scope: anyone who can write somewhere uses them, and a run starts only on a thread its person writes to. Only Owners change them.

Upstream's Workflows are the server's too, and are not cut down to a scope either. They are off until an Owner turns them on. After that an Owner or a Collaborator at server scope follows runs, answers their questions and edits their definitions, as upstream allows, and nobody else sees them, a Viewer at server scope included.

Two things upstream gives to any device with the right permission are an Owner's. Approving a project's worktree layout commands is one: an approval vouches for a command that an agent's worktree then runs. Reading a thread on a linked machine through this server is the other, for now: nothing yet decides who on this server may read what lives on that one.

A Viewer never sees files, terminals, settings, providers or connections, at any scope: files and terminals reach the server's machine and its credentials, not just its work, and the rest configures the server. A person's inbox belongs to the person, not to a scope.

### Settings

Settings configures a server, so it belongs to that server's Owners. Settings and the People page list only the servers where the person is an Owner, with a picker to choose among them, so an Owner of several servers manages them all from one client. For now, someone who is an Owner of no connected server sees only the pages about their own device, Voice too if they can write somewhere, and, on the People page, their own row, from which they leave, and who reaches each project they reach; and Settings is not divided page by page between the levels: each of upstream's pages would need its own work to be right for every level and scope, so a page is for Owners unless it is one of the few about the device itself.

### Invitations and own devices

**Sharing needs a J5 Connect.** A server shares with another person only while it is joined to a [J5 Connect](j5-connect.md), and says to join one wherever it would share. A server that has never joined one has its first owner and their own devices, and, for now, people who came in by a link before links for people retired. A server that has left keeps its people and lets no one new in.

An **invitation** brings a person in. An invitation carries a scope, a level and a lifetime. An invitation also says whether one person or many may use the invitation.

- An invitation names no person. The account that uses the invitation names the new person ([Names](#names)).
- An invitation never changes the access of someone already on the server. An Owner changes that person's access directly, and never with a link ([J5 Connect](j5-connect.md) AC171).
- An invitation for one person works once.
- An invitation for one person can carry a label. The label reminds the Owner who the invitation is for. Only Owners see the label.

The person opens the invitation, signs in at the server's J5 Connect, and is in.

An invitation for many is for Viewers only. An invitation that is forwarded lets in people nobody invited. So writing takes an Owner raising that person.

An Owner can copy any invitation again until the invitation expires or is used up. So a long-lived invitation for many is sent to more people without making another.

Someone who signs in with no invitation waits until an Owner lets that person in ([J5 Connect](j5-connect.md), the waiting room). The Owner chooses the new person's scope and level, and no name.

An Owner whose device holds upstream's Manage access shares from one Share dialog. A thread is shared from the thread itself; a project or the whole server is shared from the People page, which is the one place for both, so no project page carries a sharing section of its own. There, an Owner also widens someone already on the server to a project or the whole server from that person's own row, at the highest level they hold. When that person holds no level, the Owner chooses the level on that person's row. Nobody else shares with a person, and no agent does. A guest, who is not a person, is given a thread the same way, by an Owner, and anyone who can write to the thread sends or dismisses what the guest proposes ([J5 Connect](j5-connect.md)).

**A person's own devices.** On a server joined to a J5 Connect, a person's further device signs in. On a server that has never joined a J5 Connect, the only people are the first owner and, for now, people who came in by a link before links for people retired. The first owner pairs further devices with upstream's pairing link from Connections, which records each device as theirs.

**Links for people are retired.** Nothing an Owner hands to someone else pairs a device without a sign-in. What stays is the first owner's own pairing, an Owner's Connections link for their own device, and the links agents and servers use, which are not people's ([cross-device](../cross-device.md), [divergence D33](../upstream.md)). A device someone paired from a link for them before then keeps working; once they add a sign-in, their account's offboarding covers it too, and leaving a J5 Connect doesn't end it.

### Names

A person's name is how people and agents know that person. A name is never how the server tells people apart.

**A person with an account is named by the account.** The server's [J5 Connect](j5-connect.md) acts as the identity provider for names.

- The person shows the name that the J5 Connect gives for the account.
- The server shows that name exactly as the J5 Connect sends it. The server doesn't normalize, trim or shorten the name.
- When the account gives no name, the person's name is the local part of the account's verified email.
- When the account gives neither a name nor a verified email, the person's name is the account's username.
- When the account gives none of the three, the sign-in is refused, with a message that the J5 Connect gave no name.

A name change at the identity provider reaches the server at the next successful confirmation of the account, normally within the hour, or at the person's next sign-in. Each verified ID token the server receives updates the name, by the same order. When a refreshed token gives none of the three, the person keeps the current name. The server makes no separate name sync.

**Nobody renames a person with an account in J5.** An Owner can't rename that person. That person can't rename themselves either. The name is changed at the identity provider that the J5 Connect signs people in with.

**Names aren't unique.** Two people may have the same name. So the server never uses a name as a key.

- The server keys every person by the person id that the server makes.
- An account links to its person by the issuer of the J5 Connect and the id that J5 Connect gives the person.

People tell two people apart by what they see:

- Each person shows a full name and an avatar.
- When the J5 Connect supplies no picture, the avatar is generated. The generated avatar shows the person's initials on a colour derived from the person id. People with no account get a generated avatar too.
- When the J5 Connect supplies a picture, the picture replaces the generated avatar.
- A person's card, opened by hovering or tapping, shows the account's verified email, when the account has one.
- In places that show only text, such as push notifications, the name stands alone.

Agents tell two people apart by the person id.

- When a name has ever belonged to two people on the server, agents are told that name with the person id. That holds across the server's whole history, for people who are active or not.
- Agents are never told a person's email.
- Agents address a person by the person id. An agent can turn a person id into a friendlier display for the user.

**A person with no account keeps a local name.** These people have no account:

- the first owner of a server joined to no J5 Connect;
- a person who came in before the server joined a J5 Connect, and who hasn't added a sign-in;
- a person who lost their account, because an Owner removed their sign-in or the server left its J5 Connect.

A person who lost their account keeps the last name the J5 Connect gave. That name becomes the person's local name.

A person with a local name changes that person's own name. An Owner changes the local name of anyone who has one. A local name may be the same as another person's name, whether someone typed it or kept it from a lost account. A server's first owner gives a local name on the first owner's first device, before the server is used.

The account's name takes over from a local name in two cases:

- When a person with a local name adds a sign-in, the account's name takes over.
- When the Owner who joins the server by signing in has a local name, the account's name takes over.

Agents are told the old name and the new name whenever a person's name changes. A message keeps the name its author had when the message was sent.

### Leaving and removal

A person leaves a scope they hold from their own client. An Owner removes a person's level at a scope, or the person altogether, which ends their devices. A person's messages stay in the threads they wrote in, under the name they had then. The first owner cannot be removed or lowered: the server's own machine is theirs.

### What it is not

- **Not containment.** Anything that can write reaches the whole machine through its agents and terminals.
- **Not identity without a J5 Connect.** Only an account a J5 Connect vouches for says who someone is, and only once the account is a person's. A server that has never joined one knows no account.
- **Not isolation.** Every person's agents run with the server's one set of provider and git credentials.

### Later

Set aside on purpose, each tracked where it is linked. An item leaves this list when the definition takes it in.

- Settings worked through page by page for Collaborators and Viewers, and with it archiving and deleting for those who are not Owners ([#630](https://github.com/Jacksondr5/j5code/issues/630)).
- Sharing, leaving and renaming from the mobile app ([#609](https://github.com/Jacksondr5/j5code/issues/609)).
- A Viewer watching a thread's preview tabs ([#540](https://github.com/Jacksondr5/j5code/issues/540)).
- Reading a linked machine's threads by scope, including when the two servers have different Owners ([#1695](https://github.com/Jacksondr5/j5code/issues/1695)).
- Leaving one thread inside a project or server one holds as a whole, and the rest of the set-aside list ([#542](https://github.com/Jacksondr5/j5code/issues/542)).

## Acceptance criteria

### People and devices

1. Every paired device belongs to exactly one person, and every person's id is stable across restarts and independent of how the device signed in.
2. The desktop app on the server's own machine, and the link the server prints when it starts, pair a device as the first owner.
3. A pairing link made in upstream's Connections settings, which only Owners are shown, pairs a device for the person whose device made it. On a joined server, a person's further device signs in ([J5 Connect](j5-connect.md) AC24).
4. On the server's own machine, an Owner runs `j5 pair` to make a link for one more device of that Owner's own, choosing the Owner as AC65 to AC67 say.
5. Only `j5 auth pairing create` run on the server's own machine makes a link with no person, and a device paired from that link is the first owner's: it is not asked whose it is, and nothing on it can choose another person. A link made in upstream's Connections settings always belongs to the Owner who made it. A session that is no person's, such as a peer server's, the CLI's own or an older device no one has claimed, cannot make a Connections link, and neither can a session of someone who isn't an Owner. This rule goes only so far: anyone who can run an agent turn on the server has the machine's shell, which is the first owner's trust, and a bare link adds nothing to that.
6. A server's first owner gives a local name on the first owner's first device to connect, before that device can use the server.
7. Devices paired before this definition held belong to the first owner.

#### Choosing the Owner for `j5 pair`

65. `j5 pair --email <email>` chooses an Owner with an account, by the verified email of that Owner's account. An Owner with an account is chosen only by email.
66. `j5 pair --person <name>` chooses only an Owner with no account, by that Owner's local name.
67. When more than one Owner with no account has the `--person` name, `j5 pair` refuses and lists those Owners.

#### What `j5 pair` and `j5 auth pairing create` do

82. When the `--email` or the `--person` finds no Owner that AC65 or AC66 allows, `j5 pair` refuses, makes no link, and lists the Owners. That includes a `--person` name that matches only an Owner with an account.
83. `j5 pair` without `--email` or `--person` refuses and lists the Owners.
84. Neither `j5 pair` nor `j5 auth pairing create` creates a person.
85. Neither `j5 pair` nor `j5 auth pairing create` makes a link for anyone below Owner.
86. A device paired with `j5 pair` is not tied to a sign-in, so leaving a J5 Connect doesn't end the device.
87. A suspension of the Owner refuses a device that Owner paired with `j5 pair`.
88. Removing the Owner, or ending the device, ends a device paired with `j5 pair`.
89. `j5 auth pairing create` takes no `--email`. Run without `--person`, it makes the link of AC5.
90. Upstream's `--scope` narrows the device's permissions, within the person's level, as upstream's flag does.
91. Both `j5 pair` and `j5 auth pairing create` say what they did.

#### Pairing through a link

92. A linked machine cannot have this server make a pairing. A request that arrives through a link for a pairing for one of that machine's clients, or for a link code for another machine, is refused, and no client offers to ask for one.

### Scopes and levels

8. A person holds a level at the server, at a project, or at a thread; Owner is offered at server scope only.
9. A thread's scope covers the thread and every agent beneath it at any depth, including one in another project, and not the thread above it, an agent it only exchanged messages with, or a fork of it. For now, a Peer Agent is beneath the thread it is placed under today, so one whose parent thread is deleted leaves the scope of every thread above that parent ([#1204](https://github.com/Jacksondr5/j5code/issues/1204)).
10. What a scope covers is decided when it is read: a thread started in a covered project, an agent spawned beneath a covered thread, and a project added to the server appear for each person whose scope covers them, without anyone sharing them.
11. Where two of a person's levels cover the same thread, the higher applies.
12. Changing a person's level or scope changes what their connected devices show and can do without the person pairing by hand.

### What each level can do

13. A Viewer reads what their scope shows and can change nothing; every request from a Viewer for anything outside their scope, or for a change, is refused by the server.
14. A Collaborator can do within their scope everything an Owner can, except configure the server, share it, for now archive or delete a thread, and, at thread scope, start a thread, fork one or merge one back; the one thread they may delete is a side chat of a thread they can write to, including when closing an unused side chat deletes it.
15. An Owner configures the server and shares it.
16. Each level's upstream permissions are listed by name in one place, and a device never holds more than its person's highest level's set: a Viewer "View environment"; a Collaborator "View environment", "Operate tasks", "Control previews", "View diagnostics and usage", "View terminals", "Use terminals", "Change source control", "Read files", "Write files" and "View relay"; an Owner every permission upstream lets a client be given. J5 never gives upstream more permissions for a request than its device holds. When the server starts, a device holding a permission its level no longer gives loses its session and takes a new one, as AC17 says; a device that only lacks a permission newly added to its level keeps its session and gains it with its next new session, at a change of its person's level or when it pairs again.
17. When a person's level changes, each device paired as them loses its session at once, on open connections too, so a lowered level takes effect at once. Each device, the mobile app and a server added to web or desktop from a link included, takes by itself a new session holding the new level's permissions in place of the old one, and reconnects once; one that is offline gets its new session when it next connects, while its old one is within its lifetime, and after that it is paired again by hand.
18. A device paired from upstream's Connections settings with permissions chosen there keeps, in any new session, only the chosen permissions its person's level allows.
19. A Collaborator at server scope adds projects; a Collaborator at project scope or wider renames and removes a project; editing a project's scripts follows upstream's permission for environment settings, so only an Owner does it.
20. Installing a skill from a catalog is for Owners; seeing and using skills, Personas and scheduled tasks follows the scope they belong to, and changing a Persona is an Owner's, as any setting is. Playbooks are the server's: anyone who holds Collaborator at any scope sees them and has an agent run one on a thread they write to, and only an Owner saves, renames, deletes or chooses the folders of one in the app. A Collaborator's agent can still save a Playbook through its own tool, as it can change files.

#### Layout commands and feedback cards

93. Approving a project's worktree layout commands is an Owner's: a request to approve one from anyone else is refused, whatever permissions that person's device holds, and web tells anyone else to ask an Owner.
94. An agent's feedback card in a thread is sent or declined by anyone who can write to that thread, and web and mobile offer its buttons to no one else.

### What each scope shows

21. A thread's scope shows its conversation, the agents beneath it, its diffs, its preview tabs, the pages its tools published and the scheduled tasks bound to it. For now, a Viewer sees a thread's preview tabs listed and does not watch them.
22. A project's scope adds every thread in the project, the project's artifacts, the skills in its workspace and its other scheduled tasks; a person whose scope is a thread sees a link to an artifact and cannot open it.
23. The server's scope adds every project, the Fleet page, Personas and the skills installed for the server's providers.
24. A Viewer is shown no files, file contents, terminals, settings, providers or connections at any scope.
25. A person whose scope is narrower than the server is listed only the projects and threads their scope covers, and the server refuses their request for any other, whatever client sent it.
26. Anyone who reaches a thread or a project sees the names and levels of everyone who reaches it; only an Owner sees a person's devices, their invitations and what they reach elsewhere.

#### Repositories, Workflows and linked threads

95. A Collaborator reads the repositories a project tracks when they can write to that project or to a thread in it, and the repositories a worktree holds when they can write to a thread that works in it and is not deleted; a request that names another project or another folder is refused. A Collaborator who can write to a thread adds a repository to its worktree. A Viewer is shown none of these (AC24).
96. Upstream's Workflows are shown to Owners and to Collaborators at server scope, once an Owner has turned them on. Every Workflows request from anyone else is refused, a Viewer at server scope included, and web and mobile leave that server's workflows out for them and say to ask an Owner.
97. For now, only an Owner reads a thread on a linked machine through this server; the request is refused to everyone else. Web tells them to connect to that machine directly, and the mobile app, which is told of no linked machine, offers them nothing to open.

### Settings and the first screen

27. An Owner sees all of Settings for each server they own. Settings lists only the servers where the person is an Owner, with a picker to choose among them. The People page lists them too, and for a server where the person is not an Owner it shows only their own row and, read only, who reaches each project they reach (AC26).
28. For now, someone who is an Owner of no connected server is shown only the Settings pages about their own device (on web, General, which holds only the device's own settings, Language among them, Appearance, Snap-shot and Open-source licenses; on the mobile app, its look, language and input, its saved servers, notifications and About), and the People page with their own row and the projects they reach on each server. A Collaborator anywhere is also shown Voice, where they turn voice input on for their own device; its key and model controls are an Owner's. Settings search finds only the pages a person is shown.
29. A Settings page is shown to someone who is not an Owner only if it is one of those listed; any other page, including one upstream adds later, is shown to Owners only.
30. The Welcome page is offered only to an Owner of the server the client opened first, decided by that server's answer, from the first screen and from Settings. Someone whose scope covers nothing, because they left or lost the last thing they reached, sees "Nothing is shared with you".

### Invitations

31. One kind of invitation brings a person in. An invitation carries:
    - a scope;
    - a level;
    - a lifetime of an hour, a day, seven days or thirty days, which is seven days unless the Owner says otherwise;
    - whether one person or many may use the invitation;
    - for one person, an optional label that reminds the Owner who the invitation is for.
32. An invitation is used by signing in at the server's J5 Connect, as [J5 Connect](j5-connect.md) AC21 to AC23, AC99, AC100, AC103, AC104, AC108 and AC109 say.
33. When an account that is already a person's opens an invitation, or signs in with one, that person keeps exactly the access they already have ([J5 Connect](j5-connect.md) AC171). The exception is someone already on the server with no sign-in who signs in with an invitation ([J5 Connect](j5-connect.md) AC176).
34. Only an Owner whose device holds upstream's Manage access shares with a person, and only on a server joined to a J5 Connect: a thread from its menu, its header and its details panel, and a project or the server from the People page, each opening the same Share dialog; elsewhere the control follows upstream's convention for a permission the device lacks. On a server joined to none, each of those places says to join a J5 Connect instead. No agent can share.
35. Giving a person already on the server more access produces no invitation; raising anyone to Collaborator or Owner shows the statement of AC37 before it applies. A person's row on the People page offers an Owner the whole server and each project the person does not already reach at their highest level, at that level; a narrower level the new one covers stays until an Owner removes it. When the person holds no level, the Owner chooses the level on that person's row.
36. The Share dialog shows everyone who already reaches the thing being shared, with their levels, and lets an Owner change or remove a level held on that thing; someone who reaches it through a wider scope is shown with that scope, and their level is changed only there.
37. Before an invitation for a person at Collaborator or Owner is made, the Share dialog states that the person can have an agent do anything it can do. The dialog always states that sharing a thread shares its whole history, and that sharing a project shares every thread in it.
38. An invitation uses an address at which the server is already reachable; making one opens no new route.
39. An Owner can revoke an invitation before it expires; revoking it or its expiring stops new people joining and removes no one who already joined.
40. An invitation for many people carries the Viewer level; Collaborator and Owner are offered only on an invitation for one person.
41. The Share dialog and the People page list the invitations in force, an unused invitation for one person with that invitation's label when the invitation has one, and an Owner can copy any of them again or revoke it until it expires, is revoked or, for an invitation for one person, is used.
42. Retired: the page an invitation opens is [J5 Connect](j5-connect.md) AC23, AC108 and AC109.
43. Retired: a person's further devices sign in ([J5 Connect](j5-connect.md) AC24).

#### An invitation's label

53. An invitation's label never becomes a person's name.

#### Who sees a label

68. Only Owners see an invitation's label. The invited person never sees the label.

### Names

44. Retired 2026-12-05: a local name that someone types may match another person's name, since names aren't unique (AC62, AC71).
45. A local name that someone types is one line of visible characters, with no square or angle brackets. A local name kept from a lost account stays exactly as the J5 Connect sent it (AC69, AC70).
46. A person with no account can change that person's own local name.
47. A message keeps the name its author had when the author sent the message.

#### A name from an account

54. A person with an account shows the name that the server's J5 Connect gives for the account.
55. A person with an account is named in this order:
    - the name the account gives;
    - when the account gives no name, the local part of the account's verified email;
    - when the account gives neither, the account's username.
56. Each time the server receives a verified ID token for a person's account, at a sign-in or at the hourly check, the person's name becomes the name that token gives, in the order of AC55 ([J5 Connect](j5-connect.md) AC12, AC26, AC118). When a refreshed token gives none of the three, the person keeps the current name. The server makes no separate name sync.
57. When a person with a local name adds a sign-in, the account's name replaces the local name ([J5 Connect](j5-connect.md) AC50, AC82).
58. When the Owner who joins the server by signing in has a local name, the account's name replaces that local name ([J5 Connect](j5-connect.md) AC3).

#### An account with no name

81. When an account gives no name, no verified email and no username, the sign-in is refused, and the person is told that the J5 Connect gave no name.

#### A name exactly as sent

69. The server shows an account's name exactly as the J5 Connect sends it, with no normalizing, no trimming and no length limit.

#### Losing an account

70. When a person loses their account, because an Owner removes their sign-in or the server leaves its J5 Connect, the last name the J5 Connect gave becomes that person's local name.
71. A local name may be the same as another person's name, whether someone typed the local name or kept it from a lost account.

#### No renaming in J5 for a person with an account

59. While a person has an account, J5 offers neither an Owner nor that person a way to change that person's name.
60. Retired 2026-12-05: J5 offers no rename for a person with an account (AC59), and the server keeps no separate refusal.

#### Two people with one name

61. No sign-in is refused because the name an account gives is already another person's name.
62. The server keys every person by the person id that the server makes, and never by a name.

#### How people and agents tell two people apart

72. An account links to its person by the issuer of the J5 Connect and the id that J5 Connect gives the person ([J5 Connect](j5-connect.md) AC11).
73. Each person is shown with a full name and an avatar.
74. When the J5 Connect supplies no picture, the person's avatar shows the person's initials on a colour derived from the person id, for people with or without an account.
75. When the J5 Connect supplies a picture, the picture replaces the generated avatar.
76. A person's card, opened by hovering or tapping, shows the account's verified email, when the account has one ([J5 Connect](j5-connect.md) AC81).
77. In places that show only text, such as push notifications, a person's name stands alone.
78. When a name has ever belonged to two people on the server, active or not, agents are told that name with the person id.
79. Agents are never told a person's email.
80. Agents address a person by the person id.

#### Local names

63. An Owner can change the local name of any person with no account.

#### Telling agents

64. The agents of every shared conversation a person can write to are told the person's old name and new name when the name changes in one of these ways:
    - the J5 Connect gives a new name at a confirmation of the account;
    - the person, or an Owner, changes a local name;
    - an account's name replaces a local name.

### Leaving and removal

48. A person can leave a scope they hold, from their own client: a thread from its menu, a project or the server from their own row on the People page. What it covered goes from their view, and coming back takes a level from an Owner.
49. An Owner can remove a person's level at a scope, or the person altogether; removing a person ends every device paired as them, including connections already open.
50. A device paired as the wrong person is repaired by ending it, from the People page or upstream's Connections settings, and signing in or pairing it again as the right one.
51. The first owner cannot be removed or lowered: the People page and the Share dialog offer no level control or removal on them, and a request to do either is refused.
52. A device paired from a link for a person before links for people retired keeps working. Once its person adds a J5 Connect sign-in, it falls under that account's offboarding: a suspension refuses it ([J5 Connect](j5-connect.md) AC127), and removing the person ends it. Leaving a J5 Connect doesn't end it, since the server keeps its people.

## Scenarios

- **A backup Owner.** The user runs L2 Support Rotation's server, joined to the company's J5 Connect, and makes an invitation at server scope, level Owner, for the colleague who covers when they are away. The colleague opens it and signs in with their work account; they see every project and thread, configure the server, and invite the next shift. (AC8, AC15, AC16, AC31, AC32, AC34)
- **Showing one thread.** The user shares a thread in Billing Migration with a contractor, as a Viewer. The contractor reads the thread and the two builders beneath it, sees its diffs, and finds the composer read-only. They are offered no files or terminal, and a request their altered client sends for another thread is refused. (AC9, AC13, AC21, AC24)
- **More, in place.** A week later the user makes the contractor a Collaborator on that thread. No invitation is made. The contractor's client reconnects once with its new permissions; their composer opens, and they can steer and stop the agent. (AC12, AC14, AC17, AC35)
- **The project, as it grows.** A teammate is a Collaborator on Website Redesign. Each new thread anyone starts there appears in their sidebar, and they can open the project's artifacts. (AC10, AC22)
- **An invitation for the room.** The user makes a thirty-day invitation to a thread, at Viewer, for many people, and posts it in a meeting. Each person who opens it signs in and reads the thread. The next week the user copies the same invitation from the Share dialog for two more people. (AC31, AC32, AC39, AC40, AC41)
- **A teammate's phone.** A Collaborator on Website Redesign gets a new phone. The server is joined to the company's J5 Connect, so they sign in on the phone with their work account, and it shows what they reach; no Owner is involved. (AC3)
- **Back in from the machine.** The user's only signed-in laptop is wiped while the company J5 Connect is down. On the server's own machine they run `j5 pair --email` with the verified email of their account, and pair the new laptop as themselves. Run with a Collaborator's email, the command refuses. (AC4, AC65, AC82, AC85)
- **A device nobody planned.** The desktop app connects to L2 Support's server over SSH, through a route J5 does not know, and pairs through a link the server's machine made with no person. The device is the first owner's, the user's, and opens the server without being asked whose it is. (AC5)
- **A typo.** An engineer came in before L2 Support Rotation's server joined a J5 Connect, and has no sign-in. The engineer's local name was typed as "Prya". The engineer changes the local name to "Priya". The agent of a thread the engineer writes to is told both names. The engineer's earlier messages keep the old name. (AC46, AC47, AC64)
- **A new name at work.** A teammate signs in with a work account, and writes to a thread in Website Redesign. The teammate's name changes at the company's identity provider. At the next successful check of the account, normally within the hour, the server shows the new name. Had the teammate signed in sooner, the new name would have shown then. The agent of that thread is told both names. The teammate's earlier messages keep the old name. Nobody could have changed the teammate's name in J5. (AC47, AC54, AC56, AC59, AC64)
- **Two people called Alex.** Two contractors sign in, and both accounts give the name "Alex Kim". Neither sign-in is refused. In a thread both contractors write to, each contractor shows the full name with a different generated avatar. Hovering over either one shows that contractor's email. The agent is told each name with that contractor's person id, and never the email. A year later one of them has left, and agents are still told the remaining contractor's name with the person id. (AC61, AC62, AC73, AC74, AC76, AC78, AC79)
- **A sign-in removed.** An Owner removes the sign-in of a teammate whose account gave the name "Dana Lee". The teammate stays on the server, with the local name "Dana Lee". (AC70)
- **A step down.** The backup Owner moves teams and the user makes them a Collaborator. Their laptop, open on the Fleet page, reconnects at once and no longer offers settings. (AC16, AC17)
- **Leaving and removal.** A Collaborator finishes with Website Redesign and leaves it. Later the user removes a contractor altogether; the contractor's phone, open on a thread, loses it at once, and their messages stay under their name. (AC48, AC49)

## History

- 2026-10-16 — defined (Jackson): the principles, three layers, scopes and levels, home scopes, one kind of link, devices and the first owner, names, leaving and removal. Absorbs [Shared server](shared-server.md) AC3 to AC35 and the access model that register entry D33 described ([record](../../worklog/2026-10-16-people-and-access-session.md)).
- 2026-10-17 — what holds only for now is marked so, and a Later list names what is set aside, with the issue that tracks each (Jackson).
- 2026-10-18 — someone who is not an Owner sees their own row on the People page, so they can leave a project or the server as AC48 says, and who reaches each project they reach, as AC26 says (AC27, AC28; confirmed by Jackson 2026-10-19; [#636](https://github.com/Jacksondr5/j5code/issues/636)).
- 2026-10-18 — for now a Viewer sees a thread's preview tabs listed, and watching them is set aside (AC21; Jackson's 2026-10-11 deferral of [#540](https://github.com/Jacksondr5/j5code/issues/540); confirmed by Jackson 2026-10-19).
- 2026-10-18 — a bare `j5 auth pairing create` makes a link for a device the server asks about, since upstream's desktop app runs it over SSH; `j5 pair` still refuses (AC4; confirmed by Jackson 2026-10-19; register D36).
- 2026-10-19 — Playbooks are the server's: anyone who can write uses them, Owners change them (Jackson, after [#621](https://github.com/Jacksondr5/j5code/pull/621)).
- 2026-10-19 — for now a device on the mobile app is paired again by hand after a change of level; its renewal joins sharing on mobile (AC17; Jackson, from Bryant's review of [#638](https://github.com/Jacksondr5/j5code/pull/638)).
- 2026-10-19 — changing a Persona is an Owner's, as any setting is, and a Collaborator's agent can still save a Playbook through its own tool, since sharing is trust (AC20; Jackson).
- 2026-10-27 — an Owner widens someone already on the server to a project or the whole server from their row on the People page, at their highest level (AC35; Jackson).
- 2026-10-27 — a link for one person always names who it is for, so the Share dialog and the People page can say who each unused link is for (AC31, AC32; Jackson).
- 2026-10-31 — the mobile app asks whose device it is, takes its new session when its person's level changes, and keeps Settings an Owner's, as web does, with its own list of the device's pages; managing sharing stays on web and desktop (AC5, AC6, AC17, AC28; Jackson, [#831](https://github.com/Jacksondr5/j5code/issues/831)).
- 2026-11-01 — on the mobile app the name question has a way out that touches only that server: Remove this server, and for a device the server cannot place, Not now until the app next opens; the first owner, who already holds the server, gets no Not now (AC5, AC6; Jackson at Checkpoint 1, [#870](https://github.com/Jacksondr5/j5code/issues/870)).
- 2026-11-07 — a thread's scope names the delegates it ran beside its Subagents (the term, [#952](https://github.com/Jacksondr5/j5code/issues/952)).
- 2026-11-07 — upstream's side chats (v0.1.7) are in their parent thread's scope, as Subagents are, and anyone who can write to the parent may delete one (AC14; Jackson's decisions 8 and 9 of 2026-11-05, at the advance onto upstream's stable v0.1.7).
- 2026-11-22 — at the advance onto T3 Code v0.1.11: a device whose session is bound to a key it holds, as upstream's renewing sessions now are, is paired again by hand after a change of level for now, and its own renewal is Later; General, with Language, is shown to everyone and Voice to Collaborators too, its key and models staying an Owner's; the setup wizard is upstream's Welcome page. The levels paragraph, the Settings paragraph, AC17, AC28 and AC30 reworded (Jackson, 2026-11-22; [divergence D33](../upstream.md)). AC5: such a device that paired from a link made for no one is paired again after it answers whose it is (Captain's call on a review finding, 2026-11-22).
- 2026-11-23 — for now a thread's scope follows where Peer Agents are placed today, so deleting a thread takes the Peer Agents placed beneath it out of the scopes above it, until [#1204](https://github.com/Jacksondr5/j5code/issues/1204) settles the hierarchy (AC9; Jackson, [#1171](https://github.com/Jacksondr5/j5code/issues/1171)).
- 2026-11-23 — a device whose session is bound to a key it holds takes its new session by itself after a change of level or after it answers whose it is, as every other device does, and leaves Later (AC5, AC17; [#1190](https://github.com/Jacksondr5/j5code/issues/1190)). A device never holds more than its level gives, and when the server starts, one that only lacks a newly added permission keeps its session and gains it with its next new session, so a permission upstream adds reconnects no one (AC16; Jackson, 2026-11-23). The levels paragraph reworded.
- 2026-11-28 — identity through [J5 Connect](j5-connect.md) (Jackson, 2026-11-26 to 2026-11-28): who a person is comes from the first owner's own pairing on a server that has never shared, and from an account a J5 Connect vouches for otherwise; signing in never makes a person, and pairing without a sign-in adds or claims no one but an Owner's own device. A server shares with another person only while it is joined to a J5 Connect, and knowing who someone is comes before ease for several people. Links for people are retired, keeping the first owner's own pairing and own-device pairing, which anyone may do. The first owner gains an account by joining; people who come in by signing in are named by the Owner, the invitation or the account. The Eng Lead's calls, approved by Jackson on the PR (2026-11-29/30): an invitation, used by signing in, replaces the link for a person, and a device paired from a link made with no person is the first owner's, with nothing to choose. "Inviting is easy" and "UX, then simplicity…" reworded; People and devices, the first owner, Invitations and own devices (formerly Links), Names and What it is not rewritten; AC3 to AC6, AC26, AC28, AC31 to AC35, AC37 to AC41, AC48 and AC50 reworded; AC42 and AC43 retired, their behaviour now [J5 Connect](j5-connect.md) AC23 to AC25; the authoritative identity leaves Later. Retiring links for people settles [#1263](https://github.com/Jacksondr5/j5code/issues/1263) and takes in [#632](https://github.com/Jacksondr5/j5code/issues/632) ([record](../../worklog/2026-11-26-j5-connect-design-sessions.md)).
- 2026-11-29 — Jackson's review ([record](../../worklog/2026-11-26-j5-connect-design-sessions.md)): own-device pairing is dropped. A person's further device signs in on a joined server, and on a server with no J5 Connect the first owner pairs theirs with upstream's Connections link, which stays an Owner's; AC3 rewritten, AC43 reworded, the own-device sentence of AC28 removed. Matching an account to someone already on the server is for now, with one path: they add a sign-in to themselves from a device they already use, with no Owner route ([J5 Connect](j5-connect.md) AC50). A suspension refuses even a device paired without a sign-in (AC4). People and devices, the first owner and A person's own devices (formerly Own-device pairing) reworded.
- 2026-11-29 — a link with no person is made only by `j5 auth pairing create` on the server's own machine; a Connections link always belongs to the Owner who made it, and a session that is no person's, or someone's who isn't an Owner, can't make one; anyone who can run an agent turn already has the machine's shell, the first owner's trust, so a bare link adds nothing to it (AC4, AC5; Jackson's 2026-11-29 answer to the PR's question on bare pairing links, approving them as the first owner's if no one can use one to escalate).
- 2026-11-30 — a device paired from a link for a person before links retired keeps working, falls under its person's offboarding once they add a sign-in, and isn't ended by leaving a J5 Connect (AC52 added; the links paragraph says so); the Eng Lead's calls recorded on 2026-11-28 are approved (Jackson, 2026-11-29/30, answering the docs PR's open question on link-paired devices with its option (a)).
- 2026-12-04 — on a device already paired as someone on the server, an invitation for many adds what it opens with one button and no sign-in (AC32; Jackson, 2026-12-04, with [J5 Connect](j5-connect.md)'s ways in; [record](../../worklog/2026-12-04-j5-connect-ways-in.md)).
- 2026-12-05 — a person with an account takes their name from their J5 Connect, which acts as the identity provider (Jackson, 2026-12-05; [record](../../worklog/2026-12-05-j5-connect-names-and-push.md)). The name refreshes at each confirmation, nobody renames that person in J5, and two people may share a name, shown with the account's email or username where it could be ambiguous. People with no account keep a local name until they add a sign-in. An invitation for one person carries an optional label in place of a name. People and devices, Names, the Invitations paragraph and the Cases of "Sharing is trust" rewritten; AC6, AC31, AC32, AC41 and AC44 to AC47 rewritten; AC53 to AC64 added.
- 2026-12-05 — Jackson's decisions on the names questions ([record](../../worklog/2026-12-05-j5-connect-names-and-push.md)). Names aren't unique, so the server keys every person by the person id and never by a name. People tell two people apart by a full name, an avatar and the person card's email. Agents get the person id beside a name that has ever been shared, and never the email. An account's name is shown exactly as sent, and refreshes at every confirmation of the account, at a sign-in or the hourly check, with no separate name sync. Someone who loses their account keeps the last name as a local name. `j5 pair` chooses an Owner with an account only by `--email`. An invitation's label is seen only by Owners. AC4, AC56, AC62 and AC64 rewritten; AC44 and AC60 retired, so a typed local name may match another person's; AC65 to AC80 added.
- 2026-12-05 — Jackson's evening review ([record](../../worklog/2026-12-05-j5-connect-names-and-push.md)). An invitation never changes the access of someone already on the server, and an Owner changes access directly (AC32 and AC33 rewritten; AC48 says coming back takes a level from an Owner). A name refreshes at the next successful check, normally within the hour, and a token with no name falls back to the verified email's local part (AC56). A local name kept from a lost account stays exactly as sent (AC45).
- 2026-12-05 — a person with an account is named by the account's name, then the local part of its verified email, then its username; an account with none of the three is refused at sign-in, and a refresh with none of them keeps the current name (AC55 and AC56 rewritten, AC81 added; [record](../../worklog/2026-12-05-j5-connect-names-and-push.md)).
- 2026-12-05 — a council's review, with Jackson's approval ([record](../../worklog/2026-12-05-j5-connect-names-and-push.md)). AC4 split into AC82 to AC91. AC33, AC35, AC58, AC61, AC65, AC67 and AC76 rewritten. People and devices, Invitations, Names and What it is not rewritten for people who came in by a link before links for people retired.
- 2026-12-13 — the advance onto T3 Code v0.1.12: pairing through a link is refused (AC92); approving worktree layout commands is an Owner's (AC93); a thread's writers answer an agent's feedback card (AC94); a Collaborator reads a project's tracked repositories and a worktree's where they write, and adds one to a thread they write to (AC95); upstream's Workflows follow upstream for Owners and Collaborators at server scope (AC96); reading a linked machine's thread is an Owner's for now (AC97) (Jackson, 2026-12-13).
