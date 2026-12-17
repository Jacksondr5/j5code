---
title: "J5 Connect"
kind: definition
---

# J5 Connect

## Problem

Sharing agents between people needs the server to know who each person is, on every device that person uses. The server also needs to stop knowing a person when that person leaves ([problems](../problems.md): Shared server; [use cases](../use-cases.md): L2 support). A link handed to someone falls short in three ways. A link proves nothing about who opens it. A person needs a new link from an Owner for each device. Someone who leaves the company keeps every device that person paired. Three more needs go beyond what one server can give itself: guests, outside agents, and reaching a personal server from outside the server's network. Those needs take a sign-in that a company controls, and a public address. Upstream's T3 Connect provides some of this. But T3 Connect links a server to exactly one account, and runs only as upstream's hosted service. So T3 Connect cannot let a coworker in as themselves.

## Definition

**J5 Connect** is the service a J5 server joins so that people sign in to the server instead of being sent links.

A J5 Connect signs people in by handing off to an identity provider. The identity provider is a company's own, or GitHub or Google. A J5 Connect keeps no passwords. J5 writes no sign-in of its own.

A J5 Connect can also give a server an address of the server's own, when the server asks for one. That address is the server's **gateway**. On the public J5 Connect, the gateway is public.

J5 publishes J5 Connect as one container image that anyone can run. A company runs its own J5 Connect, with the company's own identity provider. J5 runs a public J5 Connect at `connect.j5.codes` for everyone else.

**Multiplayer needs J5 Connect. Single player doesn't.**

- **Single player.** A server with one person needs no J5 Connect.
  - That person is the server's first owner. The server knows the first owner by the first owner's own pairing.
  - The first owner pairs further devices with upstream's pairing link from Connections. That link records each device as the first owner's ([People and access](people-and-access.md)).
  - A J5 Connect adds reach, through the gateway. The gateway is for using the server off the server's network, for hosted agents and for webhooks.
- **Multiplayer.** Sharing with another person, or with a guest, needs the server to be joined to a J5 Connect. The J5 Connect can be the public one or a company's.
  - A server joined to no J5 Connect lets no one else in. That server's Owners pair their own devices with links. For now, people who came in by a link before links for people retired keep the devices they have, until adding a sign-in to yourself is retired.
  - Where an Owner would share, that server says to join a J5 Connect, and nothing else.

**Identity comes first for multiplayer.** Two goals sometimes pull apart: making it easy to bring someone in, and knowing who that someone is. When the two goals pull apart, J5 chooses knowing who the person is. So an Owner can't hand anyone a code that pairs a device as a person. A code proves nothing about who opens the code. A code also outlives the job of whoever holds the code.

**A server trusts one J5 Connect.** Whoever runs a J5 Connect can sign in as anyone on the servers that trust that J5 Connect. So trusting a J5 Connect is an Owner's choice, made for each server. A company's managed policy can make that choice for the Owner.

An Owner joins a server to a J5 Connect by signing in at the J5 Connect. The J5 Connect decides, under its own rules, whether the Owner's account may add servers.

- On the public J5 Connect, the rule is an allow-list, for now.
- On a company's J5 Connect, the rule is employees or an admin group.

The server then registers itself.

Leaving a J5 Connect, or moving to another, ends every sign-in that came through the J5 Connect the server left. A warning comes first, and says who will be signed out. The device the Owner left from stays connected, with no sign-in.

**The server keeps every decision.** J5 Connect says who someone is, and nothing else. Each server keeps three decisions, as [People and access](people-and-access.md) defines them:

- which person an account is;
- what that person reaches;
- at what level that person reaches it.

Authority never replicates ([cross-device](../cross-device.md)). A J5 Connect holds no person, no level and no thread.

**An account is who a J5 Connect says someone is.** An account is known by that J5 Connect and by the id that J5 Connect gives the person. An account is never known by a name or an email ([People and access](people-and-access.md)). Signing in never makes a person by itself.

**A J5 Connect names the people who sign in.** A J5 Connect acts as the identity provider for names. A person with an account shows the name that the person's J5 Connect gives for the account. Nobody renames that person in J5. A name change at the identity provider reaches the server at the next successful confirmation of the account, normally within the hour, or at the next sign-in. [People and access](people-and-access.md) holds the rules for names.

**Signing in pairs the device you sign in on.** On a joined server, every device a person uses gets in the same way: the person signs in on that device.

- A person's first device and a person's next device work alike.
- The desktop app, a browser and a phone work alike.
- A person signs in on as many devices as that person likes.

An Owner's own pairing stays beside sign-in. An Owner's own pairing is the way back in when sign-in can't help. An Owner's own pairing has three forms ([People and access](people-and-access.md)):

- the server's own machine;
- a Connections link;
- `j5 pair`.

What happens to the account depends on what the sign-in carries.

**Invitations.** An Owner makes an invitation and chooses its scope and level. An invitation names no person.

- When the invitation is for one person, the first account that isn't on the server yet and uses the invitation becomes a new person. An invitation for one person works once.
- When the invitation is for many people, each account that isn't on the server yet and uses the invitation becomes a new person.

The new person gets the scope and level the Owner chose. The account names the new person.

**An invitation never changes the access of someone already on the server.** An Owner changes that person's access directly, and never with a link. When someone already on the server opens an invitation, the page says the person is already on the server, and as whom. The page offers a way to open the server, and says to ask an Owner to change the person's access.

- When the device is already paired as that person, no sign-in starts.
- When the device is new, the person signs in as themselves. The sign-in pairs the device, as every sign-in does.

Nothing else changes. An unused invitation for one person stays unused.

An invitation for one person can carry a label. The label reminds the Owner who the invitation is for. Only Owners see the label. The invited person never sees the label ([People and access](people-and-access.md)).

Opening an invitation does not pair the device. Signing in pairs the device.

**No invitation.**

- When the account is a person's, the account comes in as that person.
- When the account is no one's, the account waits in the **waiting room**.

An account in the waiting room waits for an Owner.

- When an Owner lets the account in, the account becomes a new person. That Owner chooses the new person's scope and level. That Owner chooses no name.
- When an Owner declines the account, no person is made.

**Joining ends links for people.** Once a server joins a J5 Connect, the server hands out only two kinds of pairing link:

- an Owner's link for that Owner's own device, which includes the first owner's startup link and a link made on the server's own machine;
- a link for an agent or a server.

Everyone else gets in by signing in. A sign-in pairs the device it happens on, and hands no one a link. No Owner hands another person a pairing link ([People and access](people-and-access.md), links for people are retired). The links that agents and servers use are not people's ([cross-device](../cross-device.md)).

**Guests.** A guest is someone with no account. A guest follows one thread through upstream's guest link. An Owner makes the guest link. A guest link is offered only on a server joined to a J5 Connect. A guest link is offered at the address the server gives guests. That address is the server's company network address, or the server's gateway.

**For now, someone already on the server adds a sign-in to themselves.** A person who came in before the server joined a J5 Connect signs in from a device that person already uses. The account then becomes that person's. No Owner matches an account to someone already on the server.

Adding a sign-in to yourself exists only while servers move their people onto J5 Connect. Adding a sign-in to yourself goes once the servers have moved their people.

J5 knows from usage data that the servers have moved their people.

- Once a day, a server reports how many of the server's people have an account (AC54).
- Usage data is on by default. So a server sends the count unless usage data is turned off (AC169).
- The count covers only the servers that send it.
- The count goes when adding a sign-in to yourself goes.

**A sign-in lasts while the J5 Connect keeps confirming it.** A refresh that the J5 Connect answers with a verified ID token confirms an account. A server checks every account when the server starts, and every hour after.

Two kinds of check suspend people:

- a check that the J5 Connect answered;
- any unanswered check, from the 24th unanswered check in a row on.

Either kind of check suspends the person of every account that has by then gone 24 hours unconfirmed. These rules say what counts:

- A server error from the J5 Connect's token endpoint counts as unanswered.
- No reply from the J5 Connect's token endpoint counts as unanswered. An identity provider's outage gives either one.
- A restart counts as a check.
- Time the server spends asleep or stopped doesn't count as a check.

So no one is suspended sooner than 24 hours after that person's account was last confirmed. On a running server, the person of a disabled account is suspended at the first answered check after those 24 hours. While the J5 Connect doesn't answer, that person is suspended within about two days at worst.

**A suspended person has no access at all.** Every request from a suspended person's devices is refused, apart from the invitation page (AC58). The MCP clients that person approved are refused too. The person's sessions and approvals stay. Owners are asked in their Inbox whether to remove the suspended person.

A suspension lifts by itself in two cases:

- When the J5 Connect confirms the account again. No one needs to sign in again.
- When an Owner removes the suspended person's sign-in.

Devices the first owner paired from the server's own machine are never suspended. The server's own machine is the root of trust, so that machine is always a way back in.

Nothing fails open. An answered check, or an unanswered check from the 24th in a row on, suspends the person of an account that has gone 24 hours unconfirmed (AC27, AC119). That person has no access, apart from the invitation page (AC58) and the devices the first owner paired from the server's own machine (AC56).

Removing a person cuts that person off for good. Removal is how an Owner offboards someone whose GitHub or Google account outlives the job. Neither GitHub nor Google says when someone leaves.

**Reach.** A client reaches a server in one of three ways:

- on the same machine;
- over a network both are on (a LAN, a tailnet, a company's private access);
- through the server's gateway.

The gateway is off until an Owner of the server turns the gateway on. The gateway gives the server one address, on a domain the server's J5 Connect serves for gateways. The address starts with a random two-word name, such as `brave-otter`. That domain is kept apart from the domain people sign in at. The server holds the gateway address through one connection that the server makes outward, so no port is opened.

The public J5 Connect runs a gateway. A company's J5 Connect runs a gateway only if the company turns the gateway on.

Servers never need the gateway to reach each other. Peering and lines stay direct ([cross-device](../cross-device.md)).

Signing in needs an address the server registered. So signing in doesn't work over a route that has no registered address, such as SSH.

Joining needs either the server's own machine, or an address people can reach the server at. So joining doesn't work over a route that has no address, such as SSH.

Turning the gateway on registers the gateway address, so people can sign in there.

**Outside agents.** An outside agent's approval page lets an Owner sign in to approve the agent. Setting up an outside agent copies an address the agent can reach. For a hosted agent, that address is the gateway's.

**Push doesn't need J5 Connect.** [Push](push.md) defines phone notifications.

**Policy.** A company's managed policy decides which J5 Connect a server may use, and which J5 Connect the clients on the company's machines may use. The policy allows one company J5 Connect, or none.

- When the policy allows none, the server lets no one new in, and the clients sign in nowhere. That lasts until the administrator changes the policy.
- When there is no policy, the Owner chooses, and the public J5 Connect is offered first.

The mobile app reads no machine policy. So a phone follows the policy of the server the phone reaches.

**Usage data.** Usage data is on by default. Where usage data is on, a server reports how J5 Connect is used. The server reports on:

- joining and leaving;
- sign-ins;
- the waiting room;
- invitations;
- people adding a sign-in to themselves;
- suspensions.

For now, once a day, the server also reports how many of its people have an account. That count says how many servers still have people to move. The count goes when adding a sign-in to yourself goes. A report never says who anyone is.

### What it is not

- **Not T3 Connect.** Upstream's T3 Connect stays hidden ([divergence D40](../upstream.md)). A J5 Connect gives each person their own account on the same server.
- **Not a relay between servers.** Messages and links between servers travel as [cross-device](../cross-device.md) defines. Nothing between servers depends on a J5 Connect.
- **Not authority.** A J5 Connect vouches for an account. A J5 Connect never decides what anyone reaches.
- **Not containment.** J5 Connect doesn't change what a person who can write is able to do ([People and access](people-and-access.md), sharing is trust, not containment).

### Later

These items are set aside on purpose. Each item is tracked in the issue it links. An item leaves this list when the definition takes the item in.

- Faster offboarding: a company's identity provider pushes deprovisioning to its J5 Connect over SCIM ([#1265](https://github.com/Jacksondr5/j5code/issues/1265)).
- Sign-up to the public J5 Connect beyond its allow-list ([#1267](https://github.com/Jacksondr5/j5code/issues/1267)).
- Joining, leaving, inviting and removing a sign-in from the mobile app, with the rest of sharing on mobile ([#609](https://github.com/Jacksondr5/j5code/issues/609)).
- Moving a server's people from one J5 Connect to another, so those people keep who they are without adding a sign-in again ([#1307](https://github.com/Jacksondr5/j5code/issues/1307)).
- Retiring a person adding a sign-in to themselves, and the daily count of people with an account (AC54), once servers have moved their people onto J5 Connect ([#1308](https://github.com/Jacksondr5/j5code/issues/1308)).

## Acceptance criteria

### Joining

1. A server is joined to at most one J5 Connect at a time.
2. Joining by signing in sends the Owner to the J5 Connect to sign in.
3. The Owner who joins by signing in signs in to the server as that account from then on.
4. Retired 2026-11-29: registering a server by hand is an operator's tool, not part of the product (History).
5. A server refuses to join a J5 Connect whose issuer or endpoints are not HTTPS, except on the machine itself.
6. Joining is offered on the server's own machine, and from a client that reached the server at an address people can reach the server at. Joining is not offered over a route that has no such address (AC65).
7. Leaving a J5 Connect is confirmed only after a warning that names who will be signed out.
8. A server joined to no J5 Connect lets in no one but its Owners' own devices, and, for now, the devices that people already have from links made before links for people retired. An Owner's own devices include the desktop app on the server's own machine (S1), and devices paired with links.
9. For now, only an account on the public J5 Connect's allow-list can add a server to the public J5 Connect.

#### Who joins and leaves

60. Only an Owner joins a server to a J5 Connect, or leaves one.
61. An Owner joins or leaves from Settings on web or desktop, or on the server's own machine.

#### Joining by signing in

62. When the J5 Connect's rules let the Owner's account add servers, the server registers itself with every address people reach the server at, and the server is joined.
63. When the J5 Connect's rules don't let the Owner's account add servers, the server stays as it was, and shows that the J5 Connect, by name, doesn't let that account add servers.
64. The Owner who joins by signing in never waits in the server's waiting room.

#### A route with no address

65. Over a route that has no address people can reach the server at, such as SSH, the client says to open the server at the server's own address.

#### Leaving

66. Joining another J5 Connect, or joining a new client at the same J5 Connect, is confirmed only after the same warning as leaving (AC7), and has the same effects as leaving (AC67 to AC74).
67. Apart from the device the Owner left from (AC71), leaving ends every device that signed in through the old J5 Connect, and every device that was paired from a device that did.
68. Leaving drops every waiting request and every unused invitation.
69. Leaving revokes every guest link.
70. Leaving clears every person's account, which lifts any suspension.
71. The device the Owner left from stays connected as that Owner's device, with no sign-in.
72. Each device that leaving ends is told the server left that J5 Connect.
73. After the server leaves, the People page shows each person whose account was cleared as having no sign-in.
74. Leaving changes nothing about what each person reaches.

#### A server joined to no J5 Connect

75. On a server joined to no J5 Connect, an Owner who goes to share with a person or a guest is told to join a J5 Connect instead.
76. A server joined to no J5 Connect refuses any request to make an invitation or a guest link.

#### Pairing links on a joined server

170. A server joined to a J5 Connect hands out no pairing link that pairs a device as a person, except an Owner's link for that Owner's own device ([People and access](people-and-access.md) AC2 to AC5). The pairing that a sign-in does on the device that signed in is not a link handed out.

### Sign-in

10. Web, desktop and the mobile app offer sign-in beside the server's own pairing, at each address the server registered.
11. An account is known by the issuer of its J5 Connect, and by the id that J5 Connect gives the person.
12. A sign-in by an account that is a person's pairs the device as that person, at that person's level, as any pairing of that person's would.
13. A device paired from a device that signed in inherits that sign-in, so whatever ends the sign-in ends the paired device too.
14. A client can be signed in to several J5 Connects at once, one for each server the client reaches through a J5 Connect.

#### Where a sign-in goes

77. A sign-in returns to the address the sign-in started from.
78. Over a route with no registered address, such as SSH, the client offers no sign-in, and says to open the server at the server's own address.

#### An account's name and email

79. Retired 2026-12-05: how an account's name and email are shown is [People and access](people-and-access.md) AC54, AC69, AC76 and AC79.
80. A name or email that the J5 Connect gives for an account never decides which person the account is.
81. An email that the J5 Connect hasn't verified is not shown.

#### Adding a sign-in to yourself

50. For now, a person already on the server who has no account adds an account to themselves, by signing in at the server's J5 Connect from a device that person already uses.

#### The account a person adds

82. The account a person adds to themselves is that person's from then on, with no Owner involved and no waiting.
83. Adding a sign-in refuses an account that is already someone's (AC96).
84. Adding a sign-in refuses a second account for a person who already has one (AC20).
85. No one else can give a person already on the server an account.

### Waiting room

15. When an account that is no one's signs in with no invitation, the sign-in makes no person.
16. On web, desktop and the mobile app, an Owner either lets a waiting account in as a new person, or declines the account.
17. Retired 2026-11-29: no account is matched to someone already on the server by an Owner; a person adds a sign-in to themselves (AC50).
18. Once an Owner lets a waiting account in, the waiting page opens the server by itself. When an app started the sign-in, the waiting page hands back to that app instead (S4, S15).
19. A declined account is told the account was declined.
20. Each person has at most one account, and a second account for a person is refused.

#### A waiting request

86. The device that signed in is told that it is waiting for an owner of the server, in a message that names the server.
87. The waiting request reaches every Owner's Inbox and the People page ([Inbox](inbox.md) AC26).

#### The waiting page's hint

178. For now, the waiting page also says that someone already on the server adds a sign-in from a device they already use (AC50).

#### An Owner's decision

88. An Owner who lets a waiting account in chooses the new person's scope and level.
89. An Owner who lets a waiting account in chooses no name for the new person ([People and access](people-and-access.md) AC54).
90. Each decision acts only on a request that is still waiting.
91. The first decision on a request settles that request for every Owner.

#### Declines, and requests that run out

92. A declined account cannot ask again for seven days.
93. A request that no Owner answers in seven days runs out.
94. An account whose request ran out is told that the request ran out, in words that differ from a decline.
95. An account whose request ran out can ask again at once.

#### Accounts and sign-ins

96. Each account is at most one person's, and a second person for an account is refused.
97. When an Owner removes a person's sign-in, the devices that signed in with that sign-in end, and so does every device paired from one of those devices (AC13).
98. When an Owner removes a person's sign-in, the person stays, with what that person reaches.

### Invitations

21. An invitation for one person works once.
22. Each account that isn't on the server yet and signs in with an invitation for many becomes a new person.
23. The page an invitation opens names the server, what the invitation opens, the level, and the J5 Connect to sign in with.
24. An invited person signs in on each further device, with no invitation.

#### An invitation for one person

99. The first person to sign in with an invitation for one person, using an account that isn't on the server yet, joins the server at the invitation's scope and level.
100. The device that first person signed in on is paired as the new person.
101. Retired 2026-12-05: an invitation never changes the access of someone already on the server (AC171 to AC173).
102. Retired 2026-12-05: an unused invitation for one person stays unused when someone already on the server opens it (AC171 to AC173).
103. An account that isn't on the server yet and signs in with an invitation for one person after the invitation was used is told the invitation was already used.

#### An invitation for many

104. When an account becomes a new person through an invitation for many, the device the account signed in on is paired as the new person.
105. Retired 2026-12-05: no one chooses a name at sign-in. The account names the new person ([People and access](people-and-access.md) AC54, AC55, AC61).
106. Retired 2026-12-05: someone already on the server who opens an invitation for many is shown that they are already on the server (AC171 to AC173).
107. Retired 2026-12-05: an invitation never adds access to someone already on the server (AC171 to AC173).

#### The invitation page

108. On a device that isn't paired with the server, the invitation page tells an invitation that was already used apart from an invitation that has ended, by expiring, by being revoked, because the thread or project it opens was deleted (AC180), or because the server left its J5 Connect while the invitation was unused (AC68).
109. On a device that isn't paired with the server, the page of an invitation that was used or has ended offers no sign-in. On a paired device, AC172 applies.
110. Retired 2026-12-05: a used invitation's page offers no sign-in, as an ended invitation's page doesn't (AC109).

#### Opening an invitation

57. Opening an invitation pairs no device.
58. An invitation opened on a device that is already paired with the server, as any person, suspended or not, starts no sign-in, and the page shows what AC172 says. The invitation page is shown even on a suspended person's device.
59. An account that is waiting to be let in, or was declined, isn't on the server yet. So that account uses an invitation as any account that isn't on the server yet does.

#### Signing in with an invitation

111. Signing in with an invitation that is still in force pairs the device that signed in, and no other device.

#### An invitation on a paired device

112. Retired 2026-12-05: an invitation never changes the access of someone already on the server (AC171 to AC173).
113. Retired 2026-12-05: the page a person already on the server sees is AC172.
114. Retired 2026-12-05: no invitation adds access to someone already on the server, so there is no button that adds it (AC171).
115. Retired 2026-12-05: an unused invitation for one person stays unused (AC173).

#### Someone already on the server

171. When an account that is already a person's on the server opens or uses an invitation, nothing about that person's access changes. When the device wasn't paired yet, the sign-in pairs the device as that person, as every sign-in does (AC12).
172. The page then says the person is already on the server, and as whom. The page offers a way to open the server, and says to ask an Owner to change the person's access.
173. An unused invitation for one person stays unused when an account that is already a person's opens it or signs in with it.

#### Someone already on the server with no sign-in

176. For now, when someone already on the server who has no sign-in signs in with an invitation, the server can't tell that person apart from someone new, so the account becomes a second person. An invitation for one person used this way is used up, as for any new person, since AC173 covers only an account that is already a person's. An Owner removes the duplicate person (S21).

#### An invitation used while waiting or declined

116. When a waiting account uses an invitation, using the invitation settles the waiting request.
117. When a declined account uses an invitation, using the invitation lifts the decline.

#### Adding a sign-in settles a waiting request

177. When a person adds a sign-in to themselves (AC50), adding the sign-in settles any waiting request for that account, and lifts any decline, as AC116 and AC117 do for an invitation.

#### An invitation whose scope is deleted

180. Deleting the thread or project an invitation opens ends that invitation.

### Own devices

25. Retired 2026-11-29: own-device pairing is dropped; a person's further device signs in, and on a server with no J5 Connect the first owner pairs theirs from Connections ([People and access](people-and-access.md) AC3).

### Offboarding

26. While a server runs, the server checks every account with its J5 Connect when the server starts, and every hour after.
27. A check that the J5 Connect answered suspends the person of every account that has by then gone 24 hours unconfirmed.
28. A restart counts as a check.
29. A refused refresh on its own suspends no one, because an account refused in one check keeps its person's access until the account has gone 24 hours unconfirmed (AC27, AC119, AC121).
30. The People page shows each person's account, and when that account was last confirmed.
31. A suspended person has no access, apart from the devices of AC56 and the invitation page (AC58).

#### Checks

118. A refresh that the J5 Connect answers with a verified ID token confirms the account.
119. From the 24th unanswered check in a row on, each unanswered check also suspends the person of every account that has by then gone 24 hours unconfirmed.
120. A check suspends no one else.
121. No one is suspended sooner than 24 hours after that person's account was last confirmed.
122. The count of unanswered checks survives a restart.
123. Time the server spends asleep or stopped counts as no check.
124. A server error from the J5 Connect's token endpoint, or no reply from that endpoint, counts as no answer.

#### The People page

125. The People page shows a suspended person as suspended.
126. The People page shows a person with no account as having no sign-in.

#### What a suspension refuses

127. Apart from the devices of AC56 and the invitation page of AC58, every request from any device of a suspended person is refused, including a device paired without a sign-in, such as a device paired from a link before links for people retired ([People and access](people-and-access.md) AC52).
128. Every request from an MCP client that a suspended person approved is refused.
129. The refusals of AC127 and AC128 include open connections.
130. Each device that AC127 refuses is told the person is suspended.
131. A suspended person's sessions, devices and MCP approvals stay.

#### Suspension

51. While anyone on a server is suspended, every Owner of the server has one Inbox item for that server, which lists each suspended person with "<person>'s account couldn't be confirmed. Remove them?" ([Inbox](inbox.md) AC28).
52. A suspension lifts by itself at the first check that confirms the account.

#### The suspension Inbox item

132. Remove in the suspension Inbox item is the removal of [People and access](people-and-access.md) AC49.
133. A person leaves the item's list when that person is removed, or when that person's suspension lifts.
134. The suspension Inbox item goes when its list is empty.
135. There is no way to keep someone suspended.

#### Lifting a suspension

136. When a check lifts a suspension, the person's devices and the MCP clients that person approved work again, with no one signing in again or approving anything again.
137. A sign-in by the account, on any device, also confirms the account and lifts the suspension.
138. Removing a suspended person's sign-in (AC97, AC98) also lifts the suspension, and leaves a person with no account.

#### The server's own machine

56. A device the first owner paired from the server's own machine is never suspended, so the server's own machine is always a way back in, even with every Owner suspended. The first owner pairs such a device in one of three ways:
    - with the desktop app;
    - with the link the server prints when the server starts;
    - with a link made on the server's own machine with no person.

#### A refresh the J5 Connect refuses for good

181. When the J5 Connect answers a check's refresh with `invalid_grant`, the server records that the account needs a sign-in.
182. The server sends no refresh for an account that needs a sign-in.
183. An account that needs a sign-in keeps its last confirmation. So the person of that account is suspended as AC27, AC119 and AC121 say, and no sooner.
184. An account stops needing a sign-in when the account signs in again (AC137), when an Owner removes the person's sign-in (AC97), when an Owner removes the person, or when the server leaves its J5 Connect (AC70).
185. While a person's account needs a sign-in and the person isn't suspended, the person has one Inbox item for the server, whatever the person's level ([Inbox](inbox.md) AC30).
186. The person's item says when the person's access ends. The person's item offers Sign in again.
187. On web and desktop, Sign in again adds the sign-in the person already has, as AC50 adds one. So Sign in again confirms the account, lifts any suspension, and pairs no device.
188. On the mobile app, Sign in again is the phone's sign-in of S28. That sign-in pairs the phone again as the same person.
189. Over a route with no registered address, the person's item offers no Sign in again. The item says to open the server at the server's own address (AC78).
190. When the person is the first owner, the item also says that the devices of AC56 keep working.
191. While anyone else's account on a server needs a sign-in, and that person isn't suspended, every Owner of the server has one Inbox item for the server. The item lists each such person with the time that person's access ends ([Inbox](inbox.md) AC32).
192. While a person isn't suspended, the People page shows the person's account that needs a sign-in as needing a sign-in, with the time the person's access ends.
193. While a person's account needs a sign-in, the person's own row on the People page offers Sign in again, even while the person is suspended.

### Guests

32. Upstream's guest link is offered only on a server that is joined to a J5 Connect and has a guest address.
33. A server has one guest address, which is the server's company network address or the server's gateway address.
34. Only an Owner whose device holds upstream's Manage access makes a guest link, as upstream allows.

#### Where a guest link would be offered

139. Where the guest link would be offered, a server joined to no J5 Connect tells an Owner to join a J5 Connect (AC75).
140. Where the guest link would be offered, a joined server with no guest address tells an Owner to set a guest address.

#### The guest address

141. On the public J5 Connect, a server's guest address is the server's gateway address.
142. Every guest link is revoked when the guest address is cleared, when the gateway is turned off while the guest address is the gateway's, or when the server leaves the J5 Connect.
143. When a guest link is revoked (AC142), the guest's page says the link ended.

#### A guest's proposed messages

144. Anyone who can write to the thread sends or dismisses the messages a guest proposes.
145. A Viewer can neither send nor dismiss the messages a guest proposes.

### Gateway

35. A server's gateway is off until one of the server's Owners turns the gateway on.
36. The gateway carries WebSockets, streaming and sign-in at the gateway address as the server's own address would.
37. A loopback address, or the address of a line, is never reachable through the gateway.
38. The public J5 Connect offers a gateway.

#### The gateway address

146. A gateway that is on gives the server one gateway address, on the gateway domain of the server's J5 Connect.
147. The gateway domain is apart from the domain people sign in at.
148. The gateway address ends when the gateway is turned off, when the server leaves the J5 Connect, or when the J5 Connect removes the server.

#### The gateway address's name

174. A gateway address has the form `<adjective>-<noun>.<gateway domain>`, with the adjective and the noun taken from fixed word lists, for example `brave-otter.<gateway domain>`.
175. The J5 Connect picks the adjective and the noun at random, and picks again when the name is already taken, since the J5 Connect knows which names are taken. The Owner doesn't choose the name.

#### Signing in at the gateway address

179. Turning the gateway on registers the gateway address as an address people sign in at (AC10).

#### Offline servers, and a company's gateway

149. A request through the gateway to a server that is offline fails at once, and nothing is held for that server.
150. A company's J5 Connect offers a gateway only when the company turns the gateway on.

### Outside agents

39. An outside agent's approval page offers a sign-in that returns to the approval.
40. Setting up a hosted outside agent copies the gateway address.

#### Approval and addresses

151. Only an Owner of the server can approve an outside agent.
152. Setting up an outside agent that isn't hosted copies an address the agent can reach.
153. Setting up an outside agent never copies a loopback address or a line address.

### Push

Push has its own definition, [Push](push.md). Every criterion that was here moved there.

41. Retired 2026-12-05: now [Push](push.md) AC1.
42. Retired 2026-12-05: now [Push](push.md) AC2.
43. Retired 2026-12-05: now [Push](push.md) AC3.
44. Retired 2026-12-05: now [Push](push.md) AC4.
45. Retired 2026-12-05: now [Push](push.md) AC5.

#### Notifications and push addresses

154. Retired 2026-12-05: now [Push](push.md) AC6.
155. Retired 2026-12-05: now [Push](push.md) AC7.
156. Retired 2026-12-05: now [Push](push.md) AC8.
157. Retired 2026-12-05: now [Push](push.md) AC9.
158. Retired 2026-12-05: now [Push](push.md) AC10.
159. Retired 2026-12-05: now [Push](push.md) AC11.
160. Retired 2026-12-05: now [Push](push.md) AC12.

### Policy

46. A managed policy that names a company J5 Connect lets the server join only that J5 Connect.
47. A managed policy that turns J5 Connect off lets the server join no J5 Connect, so the server lets no one new in.
48. Without a policy, the Owner chooses any J5 Connect.
49. A server that starts under a policy that doesn't allow the J5 Connect the server is joined to leaves that J5 Connect, with the effects of AC67 to AC70 and AC72 to AC74. The leave signs out every device AC167 names, the Owner's devices included. Devices paired with no sign-in stay, because AC167 names only devices tied to a sign-in.

#### A policy that names a company J5 Connect

161. A managed policy that names a company J5 Connect lets managed clients on that machine sign in only to that J5 Connect.
162. Under a policy that names a company J5 Connect, Settings names that J5 Connect and offers no other.

#### A policy that turns J5 Connect off

163. A managed policy that turns J5 Connect off lets managed clients on that machine sign in through no J5 Connect.
164. Under a policy that turns J5 Connect off, Settings says the organization turned J5 Connect off.
165. Under a policy that turns J5 Connect off, sharing resumes only when the administrator changes the policy.

#### No policy

166. Without a policy, the public J5 Connect is offered first.

#### Leaving at startup under a policy

167. When a server leaves a J5 Connect at startup under a policy, every device that signed in through that J5 Connect, or was paired from a device that did, is signed out.
168. After a server leaves a J5 Connect at startup under a policy, Settings says the server left because the organization's policy doesn't allow that J5 Connect.

### Usage data

53. Where usage data is on, a server reports each of these events:
    - The server joins or leaves a J5 Connect. The report records only whether the J5 Connect is the public one or a company's.
    - A sign-in is started, finished or failed, with the reason in broad buckets.
    - A waiting request is let in, declined or run out.
    - An invitation is made or used.
    - A person adds a sign-in to themselves.
    - A person is suspended, or a person's suspension is lifted.
54. For now, once a day, where usage data is on, a server reports how many people the server has, how many of those people have an account, and how many don't.
55. No report carries a name, an email, an issuer URL or an account id.

#### A refresh refused for good

194. Where usage data is on, a server reports each account whose refresh the J5 Connect refused for good (AC181). The report follows AC55.

#### When no report is sent

169. No report is sent from a server where usage data is turned off.

## Scenarios

Every way a person or a device gets into a server is one numbered scenario here. A scenario is cited as "J5 Connect S4". Follow the charts below to find your scenario. Every box a chart ends in is a scenario. Each scenario gives its starting state and its outcome precisely enough to test.

Unless a scenario says otherwise, the scenario starts from this state:

- The user is the first owner of a server that runs Billing Migration, Website Redesign and L2 Support Rotation.
- The server is joined to a J5 Connect.
- The user has an account at that J5 Connect.
- No managed policy applies.

A few words carry exact meanings here:

- A device **paired as** a person holds a session on the server as that person, at the scope and level given.
- A person **has a sign-in** when an account is that person's.
- A device is paired **with no sign-in** when the device got in in one of these ways. Nothing that ends a sign-in ends such a device.
  - the startup link;
  - the CLI;
  - the server's own machine;
  - a link made before links for people retired;
  - a Connections link made from a device with no sign-in.
- A **pairing token** is the code a pairing link carries. A sign-in page always offers a quiet way to paste a pairing token. Pasting a pairing token works the same as opening the link the token came from.

A scenario leaves out **Steps** when opening the link or page is the only step. A scenario leaves out **Sees** when the client just opens the server.

### The charts

Find your client first. Chart 1 is the desktop app, chart 2 is a browser, and chart 3 is the mobile app.

**Chart 1: the desktop app**

```mermaid
flowchart TD
  D(["The desktop app"]) --> Dwhere{"Where is the server?"}
  Dwhere -->|"On this machine"| S1["S1: paired as the first owner"]
  Dwhere -->|"Reached over SSH"| S2["S2: paired as the first owner"]
  Dwhere -->|"Reached at an address"| Dhave{"What do you have?"}
  Dhave -->|"A Connections link"| S3["S3: paired as the Owner who made it"]
  Dhave -->|"A link from j5 pair"| S34["S34: paired as the Owner it names"]
  Dhave -->|"An invitation link"| S5["S5: it opens in the browser"]
  Dhave -->|"Only the server's address"| Djoined{"Is the server joined to a J5 Connect?"}
  Djoined -->|No| S33["S33: no way in"]
  Djoined -->|Yes| Dreg{"Did the server register this address?"}
  Dreg -->|No| S9d["S9: sign-in not offered"]
  Dreg -->|Yes| Dpolicy{"Does this machine's policy allow that J5 Connect?"}
  Dpolicy -->|No| S35["S35: sign-in refused"]
  Dpolicy -->|Yes| S4["S4: sign in from the app"]
```

**Chart 2: a browser**

```mermaid
flowchart TD
  B(["A browser"]) --> Bopen{"What does it open?"}
  Bopen -->|"The link the server prints when it starts"| S6["S6: paired as the first owner"]
  Bopen -->|"A Connections link"| S7["S7: paired as the Owner who made it"]
  Bopen -->|"A link from j5 pair"| S34b["S34: paired as the Owner it names"]
  Bopen -->|"A guest link"| S39["S39: follows one thread, nothing paired"]
  Bopen -->|"An invitation link"| S10["S10: the invitation page"]
  Bopen -->|"The server's address"| Bjoined{"Is the server joined to a J5 Connect?"}
  Bjoined -->|No| S33b["S33: no way in"]
  Bjoined -->|Yes| Breg{"Did the server register this address?"}
  Breg -->|No| S9["S9: sign-in not offered"]
  Breg -->|Yes| S8["S8: sign in"]
```

**Chart 3: the mobile app**

```mermaid
flowchart TD
  M(["The mobile app"]) --> Mhave{"What do you have?"}
  Mhave -->|"A Connections or Welcome page code, scanned"| S11["S11: paired as the Owner who made it"]
  Mhave -->|"A link from j5 pair, scanned"| S34m["S34: paired as the Owner it names"]
  Mhave -->|"An invitation link"| S13["S13: it opens in the phone's browser"]
  Mhave -->|"The server's address"| Mjoined{"Is the server joined to a J5 Connect?"}
  Mjoined -->|No| S33m["S33: no way in"]
  Mjoined -->|Yes| Mreg{"Did the server register this address?"}
  Mreg -->|No| S9m["S9: sign-in not offered"]
  Mreg -->|Yes| S12["S12: sign in from the app"]
```

S4, S8, S10 and S12 end in a sign-in or an invitation page. From there, every client goes the same way. A sign-in, or an invitation opened, on a device that isn't paired follows chart 5. The cases on a device that is already paired follow chart 4.

**Chart 4: on a paired device**

```mermaid
flowchart TD
  P(["On a device already paired with the server"]) --> Pwhat{"What happens on it?"}
  Pwhat -->|"It opens an invitation, whether or not its person is suspended"| S24["S24: told they are already on the server, and nothing changes"]
  Pwhat -->|"AC127 refuses the request"| S27["S27: told why, with Sign in again, which goes to S28"]
  Pwhat -->|"Its person adds a sign-in to themselves"| take{"Whose is the account?"}
  take -->|"No one's"| S30["S30: the account becomes theirs"]
  take -->|"Someone else's"| S31["S31: refused"]
```

**Chart 5: on a device that isn't paired**

```mermaid
flowchart TD
  N(["A device that isn't paired"]) --> inv{"Did the device open an invitation?"}
  inv -->|"Yes, but it has ended"| S23["S23: told it ended"]
  inv -->|"Yes, for one person, and it was used"| S22["S22: told it was used"]
  inv -->|"Yes, and it is still good: the person signs in"| Iacct{"Whose is the account?"}
  Iacct -->|"Already a person's"| S21["S21: paired as them, and told they are already on the server"]
  Iacct -->|"No one's, but its person is already on the server with no sign-in"| S21c["S21 (c): for now, becomes a second person"]
  Iacct -->|"Waiting, or declined"| S26b["S26: becomes the invited person"]
  Iacct -->|"No one's"| kind{"For one person, or for many?"}
  kind -->|"One"| S19["S19: becomes a new person, and the invitation is used"]
  kind -->|"Many"| S20["S20: becomes a new person"]
  inv -->|"No: the person signs in"| acct{"Whose is the account?"}
  acct -->|"A person's"| susp{"Is that person suspended?"}
  susp -->|No| S14["S14: paired as them"]
  susp -->|Yes| S28["S28: confirmed, and paired as them"]
  acct -->|"No one's, but its person is already on the server with no sign-in"| S18["S18: waits as in S15, and is told to add a sign-in"]
  acct -->|"No one's, since its person or their sign-in was removed"| S29["S29: waits as in S15"]
  acct -->|"Declined less than seven days ago"| S16["S16: told it was declined"]
  acct -->|"No one's, and none of the above"| owner{"What do the Owners do?"}
  owner -->|"One lets it in"| S15["S15: paired as a new person"]
  owner -->|"One declines"| S16b["S16: told it was declined"]
  owner -->|"Nothing, for seven days"| S17["S17: the request runs out"]
```

**Chart 6: joining, leaving and removal**

```mermaid
flowchart TD
  E(["The server, or a person on it"]) --> what{"What happens?"}
  what -->|"An Owner joins a J5 Connect"| S32["S32: the server is joined"]
  what -->|"An Owner leaves the J5 Connect"| S36["S36: sign-ins end, the Owner's device stays"]
  what -->|"The server starts under a policy that doesn't allow its J5 Connect"| S37["S37: every sign-in ends"]
  what -->|"A person leaves the server"| S38["S38: nothing is shared with them"]
  what -->|"An Owner removes a person, or their sign-in"| S29b["S29: their next sign-in waits"]
  what -->|"A check finds an account a day unconfirmed, when the J5 Connect answered or on the 24th unanswered check in a row"| S27c["S27: the person is suspended"]
  what -->|"A check gets invalid_grant for an account"| S43["S43: the person is asked to sign in again"]
```

S40 and S41 are about reaching a server, not getting into a server. S42 is about what an Owner can hand to another person. So no chart leads to S40, S41 or S42.

### The desktop app

#### S1. The desktop app on the server's own machine

- **Start:** the user's laptop runs the server inside the desktop app. The server may be joined to a J5 Connect or not.
- **Steps:** the user opens the app.
- **Sees:** the first time, before anyone has used the server, a dialog asks for the user's name. The dialog can't be skipped. Then the user sees the server.
- **Outcome:**
  - The app is paired as the first owner, with no sign-in.
  - The first owner is an Owner at server scope, under the name the user gave.
  - Leaving a J5 Connect doesn't end this pairing.
  - The app is never suspended.
- **Criteria:** AC56; [People and access](people-and-access.md) AC2, AC6.

#### S2. The desktop app adds a server over SSH

- **Start:** the server runs on the user's home machine. The desktop app on the user's laptop reaches the server only over SSH. The server may be joined to a J5 Connect or not.
- **Steps:** the user adds the server over SSH in Add environment. The app runs `j5 auth pairing create` on the home machine, with no person.
- **Sees:** the server. Sign-in isn't offered on this route. In Settings › People, Join and Add sign-in are turned off. Join and Add sign-in both say to open the server at the server's own address.
- **Outcome:** the app is paired as the first owner, an Owner at server scope, with no sign-in. The app is never suspended. Anyone who can run that command on the home machine already has the first owner's trust.
- **Criteria:** AC6, AC56, AC65, AC78; [People and access](people-and-access.md) AC5; [divergence D36](../upstream.md).

#### S3. The desktop app adds a server with a Connections link

- **Start:** the user is paired in a browser as an Owner, with no sign-in, from the startup link (S6). The desktop app on the user's laptop doesn't have the server yet. The server may be joined to a J5 Connect or not.
- **Steps:** in the browser, the user makes a pairing link in Settings › Connections. On the laptop, the user either clicks the link, which opens the app, or pastes the link into Add environment.
- **Sees:** the app asks to add the server at that address. Then the app opens the server.
- **Outcome:**
  - The app is paired as the Owner whose device made the link, at server scope, with no sign-in.
  - The link works once, for five minutes.
  - If the browser had signed in, the app would inherit the browser's sign-in. Whatever ended that sign-in would end the app's pairing too.
- **Criteria:** AC13; [People and access](people-and-access.md) AC3, AC5.

#### S4. The desktop app adds a joined server by signing in

- **Start:** a teammate's laptop has the desktop app and no managed policy. The laptop has never reached the server.
- **Steps:** in Add environment, the teammate enters an address the server registered, and chooses to sign in. The teammate's system browser opens the J5 Connect. The teammate signs in. The browser hands the teammate back to the app.
- **Sees:** the app asks to add the server, then opens the server. If the teammate has to wait (S15), the browser page waits. Once the teammate is let in, the browser page sends the teammate back to the app by itself. The teammate doesn't press anything.
- **Outcome:** the app is paired as the person the teammate's account is or becomes. S14 to S18, S28 and S29 say whether the device is paired, and as whom. The system browser that carried the sign-in isn't paired.
  - If the teammate closes the waiting browser page, the teammate signs in again from Add environment once let in. By then the teammate's account is a person's, so that sign-in goes straight through (S14).
- **Criteria:** AC10, AC12, AC18, AC77.

#### S5. An invitation link on a computer with the desktop app

- **Start:** a contractor has the desktop app installed. The contractor has an invitation for one person, made for the contractor.
- **Sees:** for now, the link opens in the contractor's browser, at the invitation page (S10). The desktop app isn't involved.
- **Outcome:**
  - Signing in on the invitation page pairs the browser as the contractor (S19).
  - To use the app as well, the contractor adds the server in the app and signs in (S4).
  - That sign-in pairs the app as the contractor, with no invitation needed (S14).
- **Criteria:** AC23, AC24, AC57, AC111.

### A browser

#### S6. The startup link in a browser

- **Start:** the server runs on a machine with no screen. Nobody has used the server yet. The server prints a pairing link when the server starts.
- **Steps:** the user opens that link in a browser.
- **Sees:** a dialog that asks for the user's name, then the server.
- **Outcome:** the browser is paired as the first owner, an Owner at server scope, with no sign-in. The browser is never suspended.
- **Criteria:** AC56; [People and access](people-and-access.md) AC2, AC6.

#### S7. A browser opens a Connections link

- **Start:** the user is paired on the user's laptop as an Owner, with no sign-in. The server may be joined to a J5 Connect or not.
- **Steps:** the user makes a pairing link in Settings › Connections. The user opens the link in another browser.
- **Outcome:** the other browser is paired as the Owner who made the link, at server scope, with no sign-in. If the link were made from a device that signed in, the link would pair the other browser with that sign-in instead, as in S3.
- **Criteria:** AC13; [People and access](people-and-access.md) AC3, AC5.

#### S8. A browser opens a joined server and signs in

- **Start:** a teammate's browser has never reached the server. The browser opens an address the server registered.
- **Steps:** the teammate signs in at the J5 Connect and comes back.
- **Sees:** a page that says "Sign in to" the server. The page has one button for the server's J5 Connect, and a quieter way to use a pairing token.
- **Outcome:** the browser is paired as the person the teammate's account is or becomes. S14 to S18, S28 and S29 say whether the device is paired, and as whom.
- **Criteria:** AC10, AC12, AC77.

#### S9. A joined server opened at an address the server didn't register

This scenario applies to every client: a browser, the desktop app and the mobile app.

- **Start:** a teammate opens the server at an address the server hasn't registered, such as a tailnet name added after the server joined.
- **Sees:**
  - In a browser, a page with no sign-in. The page says to open the server at the server's own address. The page still offers a pairing token.
  - In the desktop app and the mobile app, no sign-in for that address. The app says to open the server at the server's own address.
- **Outcome:** nothing is paired.
- **Criteria:** AC10, AC78.

#### S10. A browser opens an invitation link

- **Start:** someone has an invitation. That person's browser isn't paired with the server. (A paired browser goes to S24.)
- **Sees:** the invitation page.
  - The page names the server, what the invitation opens, the level, and the J5 Connect to sign in with.
  - The page has one button to sign in at that J5 Connect.
  - An invitation that was used or has ended says which instead, and offers no sign-in (S22, S23).
- **Outcome:** opening the invitation pairs nothing. Signing in pairs this browser. S19 to S21 and S26 say as whom.
- **Criteria:** AC23, AC57, AC108, AC109, AC111.

### The mobile app

#### S11. The mobile app scans a Connections link

- **Start:** the user runs Billing Migration on the desktop app and nothing else. No J5 Connect is involved.
- **Steps:** a pairing link is shown as a code, either in Settings › Connections on the laptop or in the Welcome page's phone section. The mobile app on the user's phone scans the code.
- **Outcome:** the phone is paired as the Owner who made the link, at server scope, with no sign-in. The phone gets a notification when an agent needs the user.
- **Criteria:** [People and access](people-and-access.md) AC3; [Push](push.md) AC1; [divergence D40](../upstream.md).

#### S12. The mobile app adds a joined server by signing in

- **Start:** the mobile app on a teammate's phone doesn't have the server.
- **Steps:** the teammate adds an address the server registered, and signs in. A browser opens inside the app. The teammate signs in at the J5 Connect. The browser hands the teammate back to the app.
- **Outcome:** the app is paired as the person the teammate's account is or becomes. S14 to S18, S28 and S29 say whether the device is paired, and as whom. The app gets notifications for the threads that person reaches.
- **Criteria:** AC10, AC12, AC77; [Push](push.md) AC1, AC2.

#### S13. An invitation link opened on a phone

- **Start:** a friend gets an invitation for one person on the friend's phone. The invitation was made for the friend. The friend's account is no one's. The phone's browser isn't paired.
- **Sees:** the link opens in the phone's browser, at the invitation page (S10).
- **Outcome:** signing in on the invitation page pairs the phone's browser as the person the invitation makes (S19). The friend then adds the mobile app by signing in, with no invitation (S12, S14).
- **Criteria:** AC23, AC24, AC57, AC111.

### What signing in does

These scenarios hold on every client. "The device" is the device that signed in.

#### S14. An account that is already a person's signs in

- **Start:** a teammate is a Collaborator on Website Redesign, with a sign-in. One of the teammate's devices isn't paired.
- **Steps:** the teammate signs in on that device, with no invitation.
- **Outcome:**
  - The device is paired as the teammate, a Collaborator on Website Redesign.
  - No Owner is asked.
  - The sign-in confirms the account.
  - Whatever ends the teammate's sign-in ends this device too.
  - Whatever ends the teammate's sign-in also ends any device paired from this device.
- **Criteria:** AC12, AC13, AC24; [People and access](people-and-access.md) AC3.

#### S15. An account that is no one's waits, and an Owner lets it in

- **Start:** a new engineer's account is no one's. The engineer has no invitation.
- **Steps:** the engineer signs in. An Owner lets the engineer in from the Inbox, as a Collaborator on L2 Support Rotation.
- **Sees:**
  - The engineer sees a page that says the engineer is waiting for an owner of the server. The page names the server. For now, the page also says that someone already on the server adds a sign-in from a device they already use.
  - Every Owner gets one Inbox item, counted on that Owner's bell. The Inbox item names the account.
  - Every Owner sees a row under People › Waiting to be let in.
  - Once the engineer is let in, the page opens the server by itself, or hands back to the app that started the sign-in.
- **Outcome:**
  - The engineer becomes a new person, a Collaborator on L2 Support Rotation.
  - The Owner chose the scope and the level, and no name.
  - The new person shows the name the account gives.
  - The device that waited is paired as the new person.
  - The first Owner to decide settles the request for every Owner.
- **Criteria:** AC15, AC16, AC18, AC86, AC87, AC88, AC89, AC91, AC178; [People and access](people-and-access.md) AC54; [Inbox](inbox.md) AC26, AC27.

#### S16. An Owner declines

- **Start:** a new engineer's account is no one's. The account's request is waiting to be let in (S15).
- **Steps:** an Owner declines. Later that week, the engineer signs in again.
- **Sees:** a page that says an owner of the server declined. The page gives the date the account can ask again.
- **Outcome:**
  - No person is made, and nothing is paired.
  - For seven days, signing in again only shows the decline, and asks no Owner.
  - An invitation still works (S26).
- **Criteria:** AC16, AC19, AC59, AC92.

#### S17. Nobody answers for seven days

- **Start:** a new engineer's account is no one's. The account's request is waiting to be let in (S15).
- **Steps:** no Owner decides for seven days.
- **Sees:** a page that says the request ran out, and when the request was made. The page reads differently from a decline. The account can ask again at once.
- **Outcome:** nothing is paired. Asking again files a new request.
- **Criteria:** AC93, AC94, AC95.

#### S18. Someone already on the server, with no sign-in, signs in on a new device

- **Start:** an engineer came in by a link before the server joined a J5 Connect. The engineer has no sign-in. The engineer's new laptop isn't paired.
- **Steps:** the engineer signs in on the new laptop.
- **Sees:** the waiting page, as in S15. The waiting page also says that someone already on the server adds a sign-in from a device that person already uses (AC178).
- **Outcome:**
  - Nothing is paired, and no person is made.
  - Owners see an ordinary waiting request.
  - Once the engineer adds the sign-in from the old laptop (S30), the waiting request for that account is settled. Signing in on the new laptop then pairs the new laptop as the engineer (S14).
- **Criteria:** AC15, AC50, AC86, AC87, AC177, AC178.

### With an invitation

#### S19. An invitation for one person

- **Start:** an Owner made a seven-day invitation for one person, as a Collaborator on Website Redesign. The Owner gave the invitation the label "Sam, design". The Owner sent the invitation to Sam. Sam's account is no one's, and gives the name "Sam Okafor". Sam's browser isn't paired.
- **Steps:** Sam opens the invitation and signs in.
- **Outcome:**
  - Sam's account becomes a new person, a Collaborator on Website Redesign.
  - The new person shows the name the account gives, "Sam Okafor". The label names no one. Sam never sees the label.
  - The browser is paired as Sam.
  - No one waits, and no Owner is asked.
  - No one chooses a name.
  - The invitation is used, and leaves the Owners' list.
  - Sam's phone needs no second invitation. Sam signs in on the phone too (S12, S14).
- **Criteria:** AC21, AC24, AC57, AC99, AC100, AC111; [People and access](people-and-access.md) AC31, AC32, AC41, AC53, AC54, AC68.

#### S20. An invitation for many

- **Start:** an Owner made a thirty-day invitation for many, as a Viewer on one thread in Billing Migration. A colleague's account isn't on the server yet.
- **Steps:** the colleague opens the invitation and signs in.
- **Outcome:**
  - When the sign-in succeeds:
    - The colleague becomes a new person, a Viewer on that thread.
    - The new person shows the name the account gives. No one chooses a name.
    - The device is paired as the new person.
    - The invitation stays usable for the next person until the invitation expires or is revoked.
  - When another person already has that name, the sign-in is not refused ([People and access](people-and-access.md) AC61). Both people keep the name. Each person shows their own avatar beside the name. When both accounts have verified emails, each person's card shows that person's own verified email. Agents are told each name with that person's id.
  - When the account gives no name and has a verified email, the new person's name is the local part of that verified email.
  - When the account gives no name and no verified email, and has a username, the new person's name is the account's username.
  - When the account gives no name, no verified email and no username, the sign-in is refused. No person is made, and nothing is paired.
- **Criteria:** AC22, AC57, AC104, AC111; [People and access](people-and-access.md) AC40, AC41, AC54, AC55, AC61, AC62, AC73, AC74, AC76, AC78, AC81.

#### S21. An invitation opened on a new device by someone already on the server

- **Start:** a teammate is a Collaborator on Website Redesign, with a sign-in. The teammate's new laptop isn't paired. The teammate opens either:
  - (a) an invitation for one person, made for someone else; or
  - (b) an invitation for many, as a Viewer on a Billing Migration thread.
- **Steps:** the teammate signs in, once.
- **Sees:** a page that says the teammate is already on the server, and as whom. The page offers a way to open the server, and says to ask an Owner to change the teammate's access.
- **Outcome:** the laptop is paired as the teammate, a Collaborator on Website Redesign. Nothing else changes.
  - (a) The invitation stays unused, and still works once.
  - (b) The teammate doesn't gain the Billing Migration thread.
- **Case (c), for now:** an engineer came in by a link before the server joined a J5 Connect, and has no sign-in. The engineer opens an invitation and signs in with it. The server can't tell the engineer apart from someone new, so the account becomes a second person. An Owner removes the duplicate. To avoid this, someone already on the server with no sign-in adds a sign-in first (S30). A one-person invitation used this way is used up. This applies only while servers move their people onto J5 Connect.
- **Criteria:** AC12, AC57, AC171, AC172, AC173, AC176; [People and access](people-and-access.md) AC33, AC49.

#### S22. An invitation for one person that was already used

- **Start:** Sam used an invitation (S19). Later, either:
  - (a) Sam, or anyone else, opens the link on a device that isn't paired; or
  - (b) an account that isn't on the server yet had started signing in with the invitation before Sam used the invitation, and finishes signing in after.
- **Sees:** in (a), a page that says the invitation was already used. The page offers no sign-in.
- **Outcome:**
  - (a) Nothing is paired, and no request is filed. Sam signs in at the server's own address instead (S8, S14).
  - (b) The account is told the invitation was already used. Nothing is paired, and no request is filed.
- **Criteria:** AC21, AC103, AC108, AC109.

#### S23. An invitation that has ended

- **Start:** one of these happened:
  - the invitation expired;
  - the invitation was revoked;
  - the thread or project the invitation opened was deleted; or
  - the server left its J5 Connect.
- **Sees:** on a device that isn't paired, a page that says the invitation has ended, and says to ask an owner for a new invitation. The page has no sign-in button. A paired device sees the page of S24 instead.
- **Outcome:** nothing is paired, and no request is filed.
- **Criteria:** AC68, AC108, AC109, AC180; [People and access](people-and-access.md) AC39.

#### S24. An invitation on a device already paired

- **Start:** a teammate's browser is paired as the teammate, a Collaborator on Website Redesign. The teammate opens one of:
  - (a) an unused invitation for one person;
  - (b) an invitation for many, to a Website Redesign thread or to a Billing Migration thread the teammate doesn't reach;
  - (c) an invitation that was used or has ended; or
  - (d) any invitation, while the teammate is suspended.
- **Sees:** a page that says the teammate is already on the server, and as whom. The page offers a way to open the server, and says to ask an Owner to change the teammate's access. No sign-in starts.
- **Outcome:** nothing changes. The teammate doesn't gain the Billing Migration thread. In (a), the invitation stays unused, and still works once. In (d), the page is shown, and the teammate's other requests stay refused (S27).
- **Criteria:** AC58, AC127, AC171, AC172, AC173; [People and access](people-and-access.md) AC33.

#### S25. Retired

Retired 2026-12-05: an invitation never adds access to someone already on the server, so a paired device has no button that adds it (S24).

#### S26. An invitation used by an account that is waiting or was declined

- **Start:** a contractor's account is waiting to be let in (S15), or was declined three days ago (S16). An Owner sends the contractor either:
  - (a) an invitation for one person, as a Viewer on L2 Support Rotation; or
  - (b) an invitation for many, as a Viewer on a Billing Migration thread.
- **Steps:** the contractor opens the invitation and signs in.
- **Outcome:** the contractor's waiting request leaves every Owner's Inbox and the People page. The decline no longer applies.
  - (a) As in S19, the contractor becomes a new person, a Viewer on L2 Support Rotation. The device is paired as that person. The invitation is used.
  - (b) As in S20, the contractor becomes a new person, a Viewer on that thread. The device is paired as the new person.
  - In both, the new person shows the name the account gives.
- **Criteria:** AC21, AC22, AC59, AC99, AC100, AC104, AC116, AC117; [People and access](people-and-access.md) AC54; [Inbox](inbox.md) AC26.

### Suspension and removal

#### S27. A suspended person's devices

- **Start:** the backup Owner on L2 Support Rotation's server leaves the company. IT disables the backup Owner's account. The J5 Connect keeps answering, and stops confirming that account. The backup Owner is suspended at the first answered check after the account has gone a day unconfirmed.
- **Steps:** (a) none, while the backup Owner is suspended. Then either:
  - (b) an Owner removes the backup Owner that afternoon; or
  - (c) IT finds that the wrong account was disabled, and turns the account back on.
- **Sees:**
  - While the backup Owner is suspended, each of the backup Owner's devices is refused.
  - Each refused device shows a page that says the server couldn't confirm the account, and since when. The page offers Sign in again (S28).
  - Every Owner's Inbox has one item that lists the backup Owner, with Remove.
- **Outcome:**
  - (a) While the backup Owner is suspended, three things are refused: the backup Owner's laptop, the phone the backup Owner paired from that laptop, and the MCP client the backup Owner approved. The backup Owner's sessions and approvals stay. Devices the first owner paired from the server's own machine are never suspended.
  - (b) Removing the backup Owner ends every one of the backup Owner's devices. The Inbox item goes.
  - (c) The next check confirms the account and lifts the suspension. The backup Owner's devices and MCP client work again, with nothing to set up again. The Inbox item goes.
- **Criteria:** AC26, AC27, AC31, AC51, AC52, AC56, AC127, AC128, AC130, AC131, AC132, AC133, AC134, AC136; [People and access](people-and-access.md) AC49.

#### S28. A suspended person signs in

- **Start:** a teammate is a Collaborator on Website Redesign. The teammate was suspended after the J5 Connect's token endpoint gave no answer for a day. The token endpoint answers again.
- **Steps:** the teammate signs in on a new device, or presses Sign in again on a paired device.
- **Outcome:**
  - The sign-in confirms the account, and the suspension lifts.
  - The device is paired as the teammate, a Collaborator on Website Redesign.
  - The teammate's other devices and MCP clients work again.
  - If the J5 Connect refuses the sign-in because the account is disabled, nothing changes.
- **Criteria:** AC12, AC137.

#### S29. An account signs in after its person, or its sign-in, was removed

- **Start:** either:
  - (a) an Owner removed a contractor altogether; or
  - (b) an Owner removed a teammate's sign-in, and kept the teammate.
- **Steps:** the contractor or the teammate signs in on a device, with the same account as before.
- **Outcome:** the account is no one's, so the account waits (S15). The waiting page gives no sign of the earlier removal.
  - (a) If an Owner lets the account in, the contractor becomes a new person.
  - (b) The teammate keeps the last name the J5 Connect gave, as a local name. The teammate's devices that signed in with that sign-in ended, and so did any device paired from one of them. The teammate's devices that are paired with no sign-in keep working. From one of those devices, the teammate can add the sign-in back (S30).
- **Criteria:** AC13, AC15, AC86, AC97, AC98; [People and access](people-and-access.md) AC49, AC70.

#### S43. A refresh the J5 Connect refuses for good

- **Start:** a teammate is a Collaborator on Website Redesign. The server's hourly check gets `invalid_grant` for the teammate's account.
- **Steps:** either:
  - (a) the teammate presses Sign in again in the Inbox; or
  - (b) the teammate does nothing.
- **Sees:**
  - The teammate's Inbox has one item that says when access ends, with Sign in again.
  - Every Owner's Inbox has one item that lists the teammate.
  - On the People page, the teammate's row needs a sign-in.
- **Outcome:**
  - (a) The account is confirmed, and both items go. On web and desktop, no device is paired.
  - (b) A day after the last confirmation, the teammate is suspended (S27). Both items go, and the suspension item takes over.
- **Criteria:** AC181 to AC193; [Inbox](inbox.md) AC30 to AC33.

### Someone already on the server

#### S30. Someone already on the server adds a sign-in

- **Start:** L2 Support Rotation's server had people who came in by links before the server joined the company's J5 Connect. An engineer is a Collaborator on that server, with no sign-in. The engineer is on the laptop the engineer already uses.
- **Steps:** on the engineer's own row in Settings › People, the engineer chooses Add sign-in. The engineer signs in with the engineer's work account, and comes back.
- **Outcome:**
  - The account is the engineer's, with no Owner involved.
  - The laptop stays paired as the engineer.
  - The name the account gives replaces the engineer's local name.
  - Any waiting request for that account is settled, and any decline is lifted.
  - The engineer's next device signs in (S14).
- **Criteria:** AC50, AC82, AC177; [People and access](people-and-access.md) AC57.

#### S31. The sign-in they add is someone else's

- **Start:** as S30, but the account the engineer signs in with is already another person's.
- **Sees:** a message that says the account is already that other person's sign-in.
- **Outcome:** nothing changes. The engineer still has no sign-in.
- **Criteria:** AC50, AC83, AC96.

### Joining, leaving, policy and guests

#### S32. An Owner joins the server to a J5 Connect

- **Start:** the server is joined to no J5 Connect, and no managed policy applies. The user opens the server in a browser at the server's tailnet address.
- **Steps:** in Settings › People, the address starts on the public J5 Connect. The user chooses Sign in to join, and signs in at the public J5 Connect.
- **Outcome:**
  - When the J5 Connect lets the account add servers, the server registers itself with every address people reach the server at, and the server is joined. The account becomes the user's sign-in. So the user's next device signs in (S14) and never waits. The name the account gives replaces the local name the user gave (S1, S6).
  - When the J5 Connect doesn't let the account add servers, the server stays as it was. The server says that the J5 Connect, by name, doesn't let that account add servers.
- **Criteria:** AC1, AC2, AC3, AC9, AC48, AC60, AC61, AC62, AC63, AC64, AC166; [People and access](people-and-access.md) AC58.

#### S33. A server joined to no J5 Connect lets no one new in

- **Start:** the server is joined to no J5 Connect. Either no Owner has joined one, or a managed policy turns J5 Connect off. A friend would like in.
- **Sees:**
  - Wherever the user would share, the server says to join a J5 Connect. The server makes no invitation and no guest link.
  - Under a policy, Settings says the organization turned J5 Connect off.
  - The friend's browser, at the server's address, gets only a pairing-token form.
- **Outcome:** nothing is paired. The server refuses any request to make an invitation or a guest link.
- **Criteria:** AC8, AC32, AC47, AC75, AC76, AC139, AC164; [People and access](people-and-access.md) AC34.

#### S34. An Owner pairs a new device from the server's own machine with `j5 pair`

- **Start:** the user's only signed-in laptop is wiped while the company's J5 Connect is down. The user has an account.
- **Steps:** on the server's own machine, the user runs `j5 pair --email` with the verified email of the user's account. The user opens the link on the new laptop, in any client.
- **Outcome:**
  - The new laptop is paired as the user, an Owner at server scope, with no sign-in.
  - Leaving a J5 Connect doesn't end this pairing.
  - When the command is run with a Collaborator's email, the command refuses and lists the Owners.
- **Criteria:** [People and access](people-and-access.md) AC4, AC65, AC82, AC85, AC86.

#### S35. The desktop app, under a policy that doesn't allow the server's J5 Connect

- **Start:** the server is joined to the public J5 Connect. A teammate's work laptop has a managed policy that either:
  - (a) names the company's own J5 Connect; or
  - (b) turns J5 Connect off.
- **Steps:** in the desktop app's Add environment, the teammate chooses to sign in.
- **Sees:** a message. Join and Add sign-in show the same message.
  - (a) The message says the teammate's organization doesn't allow signing in through the server's J5 Connect, and names that J5 Connect.
  - (b) The message says the teammate's organization turned off signing in through a J5 Connect.
- **Outcome:** nothing is paired. A browser and the mobile app read no machine policy, so this refusal is the desktop app's alone. The mobile app follows the server's policy.
- **Criteria:** AC161, AC163.

#### S36. The server leaves its J5 Connect

- **Start:** the user and two teammates sign in through the J5 Connect. The user signed in on the user's laptop, and paired the user's phone from the laptop. One invitation is open. One account is waiting.
- **Steps:** on the laptop, the user chooses Leave, and confirms.
- **Sees:** before the user confirms, a warning. The warning names the two teammates and the user as the people signed out. The warning says the waiting request is dropped and the invitation ends.
- **Outcome:**
  - The laptop stays connected as the user, an Owner, with no sign-in.
  - Apart from the laptop the user left from, every device that signed in through the old J5 Connect is signed out. So is every device that was paired from a device that signed in. That includes the user's phone and the teammates' devices.
  - Each device that is signed out is told the server left its J5 Connect.
  - The waiting request is dropped.
  - The invitation ends.
  - Every guest link is revoked.
  - Every account is cleared, which lifts any suspension.
  - Everyone keeps their level. The People page shows everyone with no sign-in.
  - Each person whose account was cleared keeps the last name the J5 Connect gave, as a local name.
  - Devices paired with no sign-in stay, in every way the scenario preamble lists.
  - A Connections link made from a signed-in device inherits that sign-in. So a device paired from such a link is signed out.
  - Until the server joins again, no one new gets in (S33).
  - After the server joins again, a teammate whose devices all ended has no sign-in, and no paired device to add a sign-in from. That teammate's sign-in waits (S15). An Owner can only let that teammate in as a new person (S15).
- **Criteria:** AC7, AC8, AC13, AC67, AC68, AC69, AC70, AC71, AC72, AC73, AC74; [People and access](people-and-access.md) AC70.

#### S37. The server starts under a policy that doesn't allow its J5 Connect

- **Start:** as S36, but the company changes its managed policy. The new policy names another J5 Connect, or turns J5 Connect off.
- **Steps:** the server restarts.
- **Outcome:**
  - The server leaves its J5 Connect as in S36, except that the Owner's signed-in device doesn't stay either.
  - Every device that signed in through the J5 Connect is signed out. So is every device that was paired from a device that did. That includes the user's laptop.
  - Settings says the server left because the organization's policy doesn't allow that J5 Connect.
  - Devices paired with no sign-in, such as those the first owner paired from the server's own machine, stay and still get in (S1, S6).
- **Criteria:** AC49, AC167, AC168; [People and access](people-and-access.md) AC2, AC5.

#### S38. A person leaves the server and comes back

- **Start:** a person is a Collaborator on Website Redesign, at project scope only, with a sign-in.
- **Steps:** the Collaborator leaves Website Redesign from the Collaborator's own row on the People page.
- **Outcome:**
  - The Collaborator is still a person, with the same sign-in.
  - The Collaborator's devices stay paired, and show "Nothing is shared with you".
  - The Collaborator comes back only when an Owner gives the Collaborator a level again from the Collaborator's row. The Collaborator holds no level, so the Owner chooses the level there.
  - No invitation brings back someone already on the server (S21, S24).
- **Criteria:** AC171; [People and access](people-and-access.md) AC30, AC33, AC35, AC48.

#### S39. A guest follows a guest link

- **Start:** the server is joined to the public J5 Connect. The server's gateway is on, and is the server's guest address. The user wants a friend's eyes on one Website Redesign thread.
- **Steps:** the user shares the thread with a guest, and sends the friend the link. The friend opens the link in a browser.
- **Outcome:**
  - No person is made, and nothing is paired.
  - The friend's browser follows that one thread.
  - The friend's browser proposes messages. Anyone who can write to the thread sends or dismisses a proposed message. The user sends one of the friend's suggestions on.
  - The link ends when the user stops sharing, after 24 hours, or when the guest address goes.
- **Criteria:** AC32, AC33, AC34, AC141, AC142, AC144.

#### S42. On a joined server, a new person gets an invitation and never a pairing link

- **Start:** the server is joined to a J5 Connect. The user's browser is paired as the user, an Owner, and holds upstream's Manage access. A new teammate is not on the server.
- **Steps:**
  - The user shares Website Redesign with the teammate from the People page.
  - The user makes a pairing link in Settings › Connections, and opens the link in a browser that isn't paired.
  - On the server's own machine, the user runs `j5 pair --email` with the teammate's verified email.
- **Sees:**
  - The Share dialog makes an invitation. The Share dialog offers no pairing link.
  - Settings › Connections offers no other person to make the link for.
  - The command refuses, and makes no link.
- **Outcome:**
  - No pairing link exists that pairs a device as the teammate.
  - The browser that opened the Connections link is paired as the user, an Owner at server scope (S7).
  - The teammate gets in by opening the invitation and signing in (S19).
- **Criteria:** AC170; [People and access](people-and-access.md) AC3, AC4, AC5, AC34, AC82, AC84, AC85.

### Reach

#### S40. A home server gets a gateway address

- **Start:** the user's home server runs Website Redesign. The user wants to check on the server from outside the home network. The user also wants a hosted agent to reach the server.
- **Steps:** the user opens the server in a browser at the server's tailnet address. The user joins the public J5 Connect by signing in (S32). The user turns the gateway on.
- **Outcome:**
  - The server gets one gateway address.
  - Turning the gateway on registers the gateway address, so people can sign in there.
  - The gateway address carries sign-in, WebSockets and streaming as the server's own address does.
  - Setting up the hosted agent copies the gateway address.
  - Turning the gateway off ends the gateway address.
- **Criteria:** AC2, AC3, AC6, AC35, AC36, AC40, AC62, AC146, AC148, AC179.

#### S41. A corporate laptop is reached only through the company's gateway

- **Start:** the user's work laptop runs the desktop app. Nothing on the corporate network can reach a laptop. The company's managed policy names the company's own J5 Connect. That J5 Connect has its gateway turned on. The user turned on the laptop server's own gateway.
- **Outcome:**
  - A coworker reaches a thread on the laptop only through the company J5 Connect's gateway.
  - The public J5 Connect is never offered.
  - Whether someone outside the company can open a guest link there is up to the company gateway's own network access control.
- **Criteria:** AC35, AC46, AC150, AC162.

## History

- 2026-11-28 — defined (Jackson, 2026-11-26 to 2026-11-28): multiplayer needs a J5 Connect and single player doesn't, identity coming first for multiplayer; a server trusts one; an account is a person's sign-in, let in from the waiting room; own devices pair on every server; guest links and outside agents come back through J5 Connect; offboarding by confirmation; reach through an opt-in gateway; managed policy chooses the J5 Connect. The Eng Lead's calls, approved by Jackson on the PR (2026-11-29/30): invitations used by signing in (AC21–AC24), joining by signing in (AC2, AC3), the allow-list (AC9), the push relay's design (AC41–AC45), the policy's key (AC46–AC49, [divergence D52](../upstream.md)) and leaving at startup under a changed policy (AC49) ([record](../../worklog/2026-11-26-j5-connect-design-sessions.md)).
- 2026-11-29 — gateway addresses go on a domain of their own, apart from the one people sign in at, so a page served through a gateway can't get the sign-in domain flagged (AC35; hosting discussion on [#1281](https://github.com/Jacksondr5/j5code/issues/1281)).
- 2026-11-29 — Jackson's review of the definition ([record](../../worklog/2026-11-26-j5-connect-design-sessions.md)). Own-device pairing is dropped, superseding decision D3 of 2026-11-28: a person's further device signs in, and on a server with no J5 Connect the first owner pairs theirs from Connections; AC24 reworded, AC25 retired. Registering a server by hand is an operator's tool, not the product's, so self-registration is the one way to join; AC4 retired. Leaving warns first, naming who will be signed out, and the Owner's device that left stays connected with no sign-in, while a leave forced by policy at startup signs out everyone (AC7, AC49). Matching an account to someone already on the server is for now, while servers move their people, and has one path, a person adding a sign-in to themselves; AC16 reworded, AC17 retired, AC50 added. A lapse suspends the person, with no access until the account is confirmed again, in place of ending their sign-in sessions ([#1305](https://github.com/Jacksondr5/j5code/issues/1305)); AC27, AC29 to AC31 rewritten, AC51 and AC52 added; one Inbox item per server lists everyone suspended there, removing a suspended person's sign-in lifts the suspension, and devices the first owner paired on the server's machine are never suspended (AC56), as the admin design has them. Usage data for J5 Connect ([#1306](https://github.com/Jacksondr5/j5code/issues/1306)); AC53 to AC55 added. Moving people between J5 Connects and retiring the self-added sign-in are Later.
- 2026-11-30 — invitations used by signing in and joining by self-registration are decided, with the rest of the Eng Lead's calls listed on 2026-11-28; AC31 names a device paired from a link before links retired, which a suspension refuses ([People and access](people-and-access.md) AC52) (Jackson, 2026-11-29/30).
- 2026-11-30 — criteria numbers fixed: four criteria added on 2026-11-29 had been renumbered by the formatter into their lists, duplicating AC15 and AC32–AC34. They now carry the numbers the rest of the definitions cite: AC50 (adding a sign-in to yourself), AC51 and AC52 (the suspension Inbox item, and lifting), and AC56 (the server's own machine). No criterion's text changed.
- 2026-12-04 — the ways in, as numbered scenarios S1 to S41 with decision charts, in place of the worked examples, and cover what those did (Jackson, 2026-12-04; [record](../../worklog/2026-12-04-j5-connect-ways-in.md)). Signing in pairs the device you sign in on, the same way on every client. An invitation decides what the account becomes and pairs nothing by itself, and someone who is already a person and opens one is never sent through a sign-in that leads nowhere new. The Definition's ways in reworded; AC21 to AC23 rewritten; AC52 says a sign-in confirms the account too; AC57 to AC59 added; [People and access](people-and-access.md) AC32 names the one invitation used without signing in.
- 2026-12-05 — rewritten for clarity, with one requirement per sentence, a named subject in each, and cases in lists (Jackson's review, 2026-12-05; [record](../../worklog/2026-12-04-j5-connect-ways-in.md)). No behavior changed. Each compound criterion was split. Its first part keeps the old number, and each other part takes a new one: AC1 → AC60, AC61; AC2 → AC62, AC63; AC3 → AC64; AC6 → AC65; AC7 → AC66 to AC74; AC8 → AC75, AC76; AC10 → AC77, AC78; AC11 → AC79 to AC81; AC50 → AC82 to AC85; AC15 → AC86, AC87; AC16 → AC88 to AC91; AC19 → AC92 to AC95; AC20 → AC96 to AC98; AC21 → AC99 to AC103; AC22 → AC104 to AC107; AC23 → AC108 to AC110; AC57 → AC111; AC58 → AC112 to AC115; AC59 → AC116, AC117; AC26 → AC118, its People-page clause already being AC30; AC27 → AC119 to AC121; AC28 → AC122 to AC124; AC30 → AC125, AC126; AC31 → AC127 to AC131; AC51 → AC132 to AC135; AC52 → AC136 to AC138; AC32 → AC139, AC140; AC33 → AC141 to AC143; AC34 → AC144, AC145; AC35 → AC146 to AC148; AC36 → AC149; AC38 → AC150; AC39 → AC151; AC40 → AC152, AC153; AC42 → AC154; AC43 → AC155 to AC158; AC44 → AC159, AC160; AC46 → AC161, AC162; AC47 → AC163 to AC165; AC48 → AC166; AC49 → AC167, AC168; AC55 → AC169.
- 2026-12-05 — Jackson's review of the criteria ([record](../../worklog/2026-12-05-j5-connect-names-and-push.md)). A J5 Connect names the people who sign in, so an Owner no longer names anyone: AC22, AC89, AC99 and AC100 rewritten, and AC105, the step for choosing a name, retired ([People and access](people-and-access.md) owns the rules for names). Joining ends links for people, stated once in its own paragraph, with AC170 and S42 added. The waiting-room bullets split. The count of people with an account (AC54) tells J5 when adding a sign-in to yourself can go, and goes with it, for now. Push moved to its own definition: AC41 to AC45 retired as [Push](push.md) AC1 to AC5, and AC154 to AC160 as Push AC6 to AC12. From an automated review: AC111 covers only an invitation still in force; the desktop and mobile charts check for a registered address, so S9 covers every client; S36 keeps only Connections-link devices made with no sign-in; S41 turns the laptop's own gateway on.
- 2026-12-05 — Jackson's decisions on the names questions ([record](../../worklog/2026-12-05-j5-connect-names-and-push.md)), with [People and access](people-and-access.md) owning the rules. A name change reaches the server at the next successful confirmation of the account, normally within the hour, or at the next sign-in. Only Owners see an invitation's label. `j5 pair` chooses an Owner with an account by email (S34, S42, and the charts' labels). A person whose account is cleared keeps the last name as a local name (S29, S36). S20 shows two people with one name apart by avatar, email on the card, and person id for agents.
- 2026-12-05 — Jackson's evening review ([record](../../worklog/2026-12-05-j5-connect-names-and-push.md)). An invitation never changes the access of someone already on the server. The page says the person is already on the server, and to ask an Owner; an Owner changes access directly, never with a link. AC58, AC59 and AC99 rewritten; AC101, AC102, AC106, AC107 and AC112 to AC115 retired; AC171 to AC173 added; S21, S24 and S38 rewritten, S25 retired, and charts 4 and 5 changed. A server joined to no J5 Connect lets in no one but its Owners' own devices and, for now, devices people already have (AC8). The pages of a used and an ended invitation both offer no sign-in: AC109 rewritten, AC110 retired, S10 and S22 changed. A gateway address is a random `<adjective>-<noun>` name (AC174, AC175). In S4, the waiting page hands back to the app by itself. Criteria about invitations say "an account that isn't on the server yet" (AC22, AC99, AC100, AC103). A name refreshes at the next successful check, normally within the hour.
- 2026-12-05 — a council's review, with Jackson's approval ([record](../../worklog/2026-12-05-j5-connect-names-and-push.md)). For now, someone already on the server with no sign-in who uses an invitation becomes a second person, and an Owner removes the duplicate (AC176, S21 case c, chart 5). Adding a sign-in to yourself settles a waiting request and lifts a decline (AC177), and the waiting page's hint is a criterion (AC178). Turning the gateway on registers its address for sign-in (AC179), and the J5 Connect picks the gateway name (AC175). Deleting what an invitation opens ends the invitation (AC180). AC6, AC8, AC18, AC31, AC49, AC56, AC58, AC97, AC108, AC109, AC127, AC169 and AC173 rewritten; AC79 retired. The Definition's lines on failing open, joining and the gateway reworded. Scenarios S2, S4, S8, S9, S12, S15, S18, S20, S21, S23, S24, S29, S30, S34, S36, S37, S38, S40 and S42 brought in step, and the preamble lists every way a device gets in with no sign-in.
- 2026-12-14 — Jackson approved, from the Outer Loop design package for [#1663](https://github.com/Jacksondr5/j5code/issues/1663), what happens when the J5 Connect refuses a check's refresh for good (`invalid_grant`). The server stops sending that refresh, and the 24-hour suspension is unchanged. The person gets an Inbox item with Sign in again, and Owners get one listing them. AC181 to AC194, S43 and a box in chart 6 added. Adding a sign-in (AC50) is how a person signs in again on web and desktop, so no device is paired.
