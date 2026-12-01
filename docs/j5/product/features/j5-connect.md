---
title: "J5 Connect"
kind: definition
---

# J5 Connect

## Problem

Sharing agents between people needs the server to know who each person is, on every device they use, and to stop knowing when they leave ([problems](../problems.md): Shared server; [use cases](../use-cases.md): L2 support). A link handed to someone proves nothing about who opens it, a person needs a new one from an Owner for each device, and someone who leaves the company keeps every device they paired. Guests, outside agents and reaching a personal server from outside its network all need more than one server can give itself: a sign-in that a company controls, and a public address. Upstream's T3 Connect provides some of this, but links a server to exactly one account and runs only as upstream's hosted service, so it cannot let a coworker in as themselves.

## Definition

**J5 Connect** is the service a J5 server joins so that people sign in to it instead of being sent links. A J5 Connect signs people in by handing off to an identity provider: a company's own, or GitHub or Google. It keeps no passwords, and J5 writes no sign-in of its own. It can also give a server that asks an address of its own, its **gateway**, public on the public J5 Connect. J5 publishes it as one container image that anyone can run. A company runs its own, with its own identity provider, and J5 runs a public one at `connect.j5.codes` for everyone else.

**Multiplayer needs J5 Connect; single player doesn't.**

- **Single player.** A server with one person needs no J5 Connect. That person is its first owner, known by the first owner's own pairing, and they pair their own further devices with upstream's pairing link from Connections, which records each device as theirs ([People and access](people-and-access.md)). A J5 Connect adds reach: the gateway, for using the server off its network, for hosted agents and for webhooks.
- **Multiplayer.** Sharing with another person, or with a guest, needs the server to be joined to a J5 Connect, public or a company's. A server joined to none lets no one new in: where an Owner would share, it says to join a J5 Connect, and nothing else.

**Identity comes first for multiplayer.** Where making it easy to bring someone in and knowing who they are pull apart, J5 knows who they are: an Owner can't hand anyone a code that pairs a device as a person, because a code proves nothing about who opens it and outlives the job of whoever holds it.

**A server trusts one J5 Connect.** Whoever runs a J5 Connect can sign in as anyone on the servers that trust it, so trusting one is an Owner's choice, made for each server, and a company's managed policy can make it for them. An Owner joins by signing in at the J5 Connect, which decides under its own rules whether that account may add servers: an allow-list on the public one, for now, and employees or an admin group on a company's. The server then registers itself. Leaving a J5 Connect, or moving to another, ends every sign-in that came through it, after a warning that says who will be signed out; the Owner's device that left stays connected, with no sign-in.

**The server keeps every decision.** J5 Connect says who someone is and nothing else. Which person an account is, what they reach and at what level stay with each server, as [People and access](people-and-access.md) defines them. Authority never replicates ([cross-device](../cross-device.md)): a J5 Connect holds no person, no level and no thread.

**An account is who a J5 Connect says someone is**, known by that J5 Connect and the id it gives them, never by a name or an email ([People and access](people-and-access.md)). Signing in never makes a person by itself. On a joined server there are two ways in, and a guest:

- **Another person** is invited, and signs in to use the invitation, or signs in without one and waits in the **waiting room** until an Owner lets them in as a new person, or declines.
- **Your own next device** signs in.
- **A guest**, someone with no account, follows one thread through upstream's guest link, which an Owner makes. It is offered only on a server joined to a J5 Connect, at the address the server gives guests: its company network address, or its gateway.

**For now, someone already on the server adds a sign-in to themselves.** A person who came in before the server joined a J5 Connect signs in from a device they already use, and the account becomes theirs. No Owner matches an account to someone already on the server. This exists only while servers move their people onto J5 Connect, and goes once they have.

**A sign-in lasts while the J5 Connect keeps confirming it.** A refresh that the J5 Connect answers with a verified ID token confirms an account. A server checks every account when it starts and every hour after. A check that the J5 Connect answered, or any unanswered check from the 24th in a row on, suspends the person of every account that has by then gone 24 hours unconfirmed; a server error or no reply from the J5 Connect's token endpoint, as an identity provider's outage gives, counts as unanswered. A restart counts as a check, and time the server spends asleep or stopped doesn't. So no one is suspended sooner than 24 hours after their account was last confirmed, and on a running server a disabled account's person is suspended at the first answered check after that, or within about two days at worst while the J5 Connect doesn't answer. A suspended person has no access at all: every device of theirs is refused, and so are the MCP clients they approved, but their sessions and approvals stay. Owners are asked in their Inbox whether to remove them. The suspension lifts by itself when the J5 Connect confirms the account again, with no one signing in again, or when an Owner removes that person's sign-in. Devices the first owner paired on the server's own machine are never suspended: the machine is the root of trust, so it is always a way back in. Nothing fails open: an account is confirmed, or its person has no access. Removing a person cuts them off for good, and is how an Owner offboards someone whose GitHub or Google account outlives the job, since neither says when someone leaves.

**Reach.** A client reaches a server on the same machine, over a network both are on (a LAN, a tailnet, a company's private access), or through the server's gateway. The gateway is off until a server's Owner turns it on. It gives the server one address on a domain its J5 Connect serves for gateways, kept apart from the domain people sign in at, and held through one connection the server makes outward, so no port is opened. The public J5 Connect runs a gateway, and a company's runs one only if the company turns it on. Servers never need the gateway to reach each other: peering and lines stay direct ([cross-device](../cross-device.md)). Signing in, like joining, needs an address the server registered, so it doesn't work over a route that has none, such as SSH.

**Outside agents.** An outside agent's approval page lets an Owner sign in to approve it, and setting one up copies an address the agent can reach, the gateway's for a hosted agent.

**Push needs no J5 Connect.** Phone notifications go through J5's push relay, a small service J5 runs beside the public J5 Connect, because only an app's publisher can push to its app. Any server can use the relay, joined to a J5 Connect or not. A server notifies only people who reach the thread, notifications are encrypted for the phone, and the relay stores none of their contents. A company's servers send the relay ciphertext, push addresses and timing, and that is all.

**Policy.** A company's managed policy decides which J5 Connect a server and the clients on its machines may use: one company J5 Connect, or none. With none, the server lets no one new in and its clients sign in nowhere, until the administrator changes the policy. Without a policy, the Owner chooses, and the public one is offered first. The mobile app reads no machine policy, so a phone follows the policy of the server it reaches.

**Usage data.** Where usage data is on, a server reports how J5 Connect is used: joining and leaving, sign-ins, the waiting room, invitations, people adding a sign-in to themselves, and suspensions, and once a day how many of its people have an account. That count says how many servers still have people to move. A report never says who anyone is.

### What it is not

- **Not T3 Connect.** Upstream's T3 Connect stays hidden ([divergence D40](../upstream.md)). A J5 Connect gives each person their own account on the same server.
- **Not a relay between servers.** Messages and links between servers travel as [cross-device](../cross-device.md) defines; nothing between servers depends on a J5 Connect.
- **Not push.** Notifications go through J5's push relay, with or without a J5 Connect.
- **Not authority.** A J5 Connect vouches for an account. It never decides what anyone reaches.
- **Not containment.** What a person who can write is able to do is unchanged ([People and access](people-and-access.md), sharing is trust, not containment).

### Later

Set aside on purpose, each tracked where it is linked. An item leaves this list when the definition takes it in.

- Faster offboarding: a company's identity provider pushes deprovisioning to its J5 Connect over SCIM ([#1265](https://github.com/Jacksondr5/j5code/issues/1265)).
- Thread titles in Live Activities, encrypted for the phone ([#1266](https://github.com/Jacksondr5/j5code/issues/1266)).
- Sign-up to the public J5 Connect beyond its allow-list ([#1267](https://github.com/Jacksondr5/j5code/issues/1267)).
- Joining, leaving, inviting, letting someone in and removing a sign-in from the mobile app, with the rest of sharing on mobile ([#609](https://github.com/Jacksondr5/j5code/issues/609)).
- Moving a server's people from one J5 Connect to another, so they keep who they are without adding a sign-in again ([#1307](https://github.com/Jacksondr5/j5code/issues/1307)).
- Retiring a person adding a sign-in to themselves, once servers have moved their people onto J5 Connect ([#1308](https://github.com/Jacksondr5/j5code/issues/1308)).

## Acceptance criteria

### Joining

1. A server is joined to at most one J5 Connect at a time, and only an Owner joins or leaves it, from Settings on web or desktop or on the server's own machine.
2. Joining by signing in sends the Owner to the J5 Connect to sign in. When that J5 Connect's rules let the account add servers, the server registers itself with every address people reach it at and is joined. When they don't, the server stays as it was and shows that the J5 Connect, named, doesn't let that account add servers.
3. The Owner who joins by signing in signs in as that account on the server from then on, and never waits in its waiting room.
4. Retired 2026-11-29: registering a server by hand is an operator's tool, not part of the product (History).
5. A server refuses to join a J5 Connect whose issuer or endpoints are not HTTPS, except on the machine itself.
6. Joining is offered only from a client that reached the server at an address people can reach it at; over a route that has none, such as SSH, the client says to open the server at its own address.
7. Leaving a J5 Connect, or joining another or a new client at the same one, is confirmed only after a warning that names who will be signed out. It then ends every other device that signed in through the old one or was paired from one that did, drops every waiting request and unused invitation, revokes every guest link, and clears every person's account, which lifts any suspension. The device the Owner left from stays connected as that Owner's, with no sign-in. Each device it ends is told the server left that J5 Connect, and the People page shows those people with no sign-in; people keep what they reach.
8. A server joined to no J5 Connect lets no one new in: in place of sharing with a person or a guest, an Owner is told to join a J5 Connect, and the server refuses any request to make an invitation or a guest link.
9. For now, only an account on the public J5 Connect's allow-list can add a server to it.

### Sign-in

10. Web, desktop and the mobile app offer sign-in beside the server's own pairing, at each address the server registered, and a sign-in returns to the address it started from. Over a route with no registered address, such as SSH, sign-in is not offered, and the client says to open the server at its own address.
11. An account is known by its J5 Connect's issuer and the id it gives the person there. A name or email it gives is shown as what it says and never decides which person the account is; an email it hasn't verified is not shown.
12. A sign-in by an account that is a person's pairs the device as that person, at their level, as any pairing of theirs would.
13. A device paired from a device that signed in inherits that sign-in: whatever ends the sign-in ends it too.
14. A client can be signed in to several J5 Connects at once, one for each server it reaches through them.

#### Adding a sign-in to yourself

50. For now, a person already on the server who has no account adds one to themselves: they sign in at the server's J5 Connect from a device they already use, and that account is theirs from then on, with no Owner involved and no waiting. An account that is already someone's is refused, as is a second account for someone who has one (AC20). No one else can give a person already on the server an account.

### Waiting room

15. An account that is no one's, signing in with no invitation, makes no person. The device is told it is waiting for an owner of the server it names, and the request reaches every Owner's Inbox and the People page ([Inbox](inbox.md) AC26).
16. On web and desktop, an Owner lets a waiting account in as a new person at a scope and level, named as the Owner chooses with the account's name filled in, or declines it. Each decision acts only on a request still waiting, and the first one settles it for every Owner.
17. Retired 2026-11-29: no account is matched to someone already on the server by an Owner; a person adds a sign-in to themselves (AC50).
18. A waiting device opens the server by itself once an Owner lets it in.
19. A declined account is told it was declined and cannot ask again for seven days; a request no Owner answers in seven days runs out, is told so apart from a decline, and can ask again at once.
20. Each person has at most one account and each account at most one person, and a second either way is refused. An Owner can remove a person's sign-in, which ends the devices that signed in with it and keeps the person, with what they reach.

### Invitations

21. The first account to sign in with an invitation for one person becomes that person, under the name the invitation carries, and is in at once; any other account that opens it later is told it was already used, and an account that is already another person's is refused while the invitation stays usable.
22. Each account that signs in with an invitation for many becomes a person of its own, named from its account; when that name is already someone's on the server or the account gives none, the person chooses one at that first sign-in. An account that is already someone's joins as themselves ([People and access](people-and-access.md) AC33).
23. The page an invitation opens names the server, what it opens, the level and the J5 Connect to sign in with, and tells an invitation already used apart from one that has expired or been revoked.
24. An invited person's further devices need no invitation: they sign in.

### Own devices

25. Retired 2026-11-29: own-device pairing is dropped; a person's further device signs in, and on a server with no J5 Connect the first owner pairs theirs from Connections ([People and access](people-and-access.md) AC3).

### Offboarding

26. While a server runs, it checks every account with its J5 Connect when it starts and every hour after; a refresh the J5 Connect answers with a verified ID token confirms the account, and the People page shows when each account was last confirmed.
27. A check that the J5 Connect answered, or any unanswered check from the 24th in a row on, suspends the person of every account that has by then gone 24 hours unconfirmed, and no one else; no one is suspended sooner than 24 hours after their account was last confirmed.
28. A restart counts as a check and the count of unanswered checks survives it; time the server spends asleep or stopped counts as none. A server error or no reply from the J5 Connect's token endpoint counts as no answer.
29. A refused refresh on its own suspends no one: an account refused in one check keeps its person's access until it has gone 24 hours unconfirmed (AC27).
30. The People page shows each person's account and when it was last confirmed, a suspended person as suspended, and a person with no account as having no sign-in.
31. A suspended person has no access: every request from any device of theirs, those paired without a sign-in included, such as a device paired from a link before links for people retired ([People and access](people-and-access.md) AC52), and from every MCP client they approved, is refused, open connections included, and each device is told the person is suspended. Their sessions, devices and MCP approvals stay. The one exception is AC56.

#### Suspension

51. While anyone on a server is suspended, every Owner of the server has one Inbox item for it, listing each suspended person with "<person>'s account couldn't be confirmed. Remove them?" ([Inbox](inbox.md) AC28). Remove there is the removal of [People and access](people-and-access.md) AC49. A person leaves the list when they are removed or their suspension lifts, and the item goes when the list is empty; there is no way to keep someone suspended.
52. A suspension lifts by itself at the first check that confirms the account: the person's devices and the MCP clients they approved work again, with no one signing in again or approving anything again. Removing a suspended person's sign-in (AC20) also lifts it, leaving a person with no account.

#### The server's own machine

56. A device the first owner paired on the server's own machine, with the desktop app, the link the server prints when it starts or a link made there with no person, is never suspended, so the server's machine is always a way back in, even with every Owner suspended.

### Guests

32. Upstream's guest link is offered only on a server joined to a J5 Connect that has a guest address. Where it would be offered, a server joined to none tells an Owner to join a J5 Connect (AC8), and a joined server with no guest address tells an Owner to set one.
33. A server has one guest address: its company network address or its gateway address, and on the public J5 Connect it is the gateway's. Clearing it, turning the gateway off when it is the gateway's, or leaving the J5 Connect revokes every guest link, and each guest's page says the link ended.
34. Only an Owner whose device holds upstream's Manage access makes a guest link, as upstream allows. Anyone who can write to the thread sends or dismisses the messages a guest proposes; a Viewer can do neither.

### Gateway

35. A server's gateway is off until one of its Owners turns it on. On, it gives the server one gateway address on its J5 Connect's gateway domain, apart from the domain people sign in at, which ends when the gateway is turned off, the server leaves the J5 Connect, or the J5 Connect removes the server.
36. The gateway carries WebSockets, streaming and sign-in at the gateway address as the server's own address would; a request to a server that is offline fails at once, and nothing is held for it.
37. A loopback address, or the address of a line, is never reachable through the gateway.
38. The public J5 Connect offers a gateway; a company's offers one only when the company turns it on.

### Outside agents

39. An outside agent's approval page offers sign-in, which returns to the approval, and only an Owner of the server can approve.
40. Setting up an outside agent copies the gateway address for a hosted agent, and otherwise an address the agent can reach, never a loopback or line address.

### Push

41. A phone receives notifications from every server it is paired with or signed in to, through J5's push relay, whether or not the server has joined a J5 Connect.
42. A server notifies a person only about threads they reach, and what needs them includes the Inbox asks addressed to them.
43. Each phone gets a sealed push address from the relay and gives it to each server. Whoever holds the address can push only to that phone. Signing out of a server or revoking the device there drops the address, and the phone can replace it.
44. A notification is encrypted for the phone, and the relay stores no contents or tokens; a phone that cannot decrypt one shows generic text.
45. A phone shows one Live Activity per server, with generic status and no thread titles.

### Policy

46. A managed policy that names a company J5 Connect lets the server join only that one, and lets managed clients on that machine sign in only to it; Settings names it and offers no other.
47. A managed policy that turns J5 Connect off lets the server join none, so it lets no one new in, and lets managed clients on that machine sign in through none; Settings says the organization turned it off, and sharing resumes only when the administrator changes the policy.
48. Without a policy, the Owner chooses any J5 Connect, and the public one is offered first.
49. A server that starts under a policy that doesn't allow the J5 Connect it is joined to leaves it, as AC7 says except that no device stays: every device that signed in through it, or was paired from one that did, is signed out. Settings says it left because the organization's policy doesn't allow that J5 Connect.

### Usage data

53. Where usage data is on, a server reports: joining or leaving a J5 Connect, recording only whether it is the public one or a company's; a sign-in started, finished or failed, with the reason in broad buckets; a waiting request let in, declined or run out; an invitation made or used; a person adding a sign-in to themselves; and a person suspended or their suspension lifted.
54. Once a day, where usage data is on, a server reports how many people it has, how many of them have an account, and how many don't.
55. No report carries a name, an email, an issuer URL or an account id, and none is sent where a person or the server has turned usage data off.

## Scenarios

- **One laptop.** The user runs Billing Migration on the desktop app and nothing else. Their phone pairs with the pairing link the laptop's Connections settings show, and gets notifications when an agent needs them. No J5 Connect is involved. (AC41)
- **A laptop and a home server.** The user's home server runs Website Redesign. To check on it from outside the home network, and to let a hosted agent reach it, the user opens it in a browser at its tailnet address, joins the public J5 Connect by signing in, and turns the gateway on. The server gets one gateway address; turning the gateway off ends it. (AC2, AC3, AC6, AC35, AC36, AC40)
- **A friend, one thread.** The user wants a friend's eyes on one Website Redesign thread. Their server is joined to the public J5 Connect with its gateway on, so they share the thread with a guest and send the friend the link; the friend watches in a browser and the user sends one of the friend's suggestions on. Another time the friend signs in instead, lands in the waiting room, and the user lets them in as a Viewer on that thread. (AC15, AC16, AC32–AC34)
- **A corporate laptop.** The user's work laptop runs the desktop app; nothing on the corporate network can reach a laptop. A coworker can see a thread only through the company J5 Connect's gateway, which the company turned on. The company's policy names its own J5 Connect, so the public one is never offered. Whether someone outside the company can open a guest link there is the company gateway's own network access control, which the company sets. (AC38, AC46)
- **A shared personal server.** The user shares their home server's Website Redesign project with a friend who has no company J5 Connect. The server is joined to the public one, so the user makes an invitation for the friend as a Collaborator; the friend signs in with GitHub and is in. The friend's phone needs no second invitation: they sign in there too. (AC21, AC24)
- **Moving onto the company's J5 Connect.** L2 Support Rotation's server had people who came in by links before it joined the company's J5 Connect. Each engineer opens the server on the laptop they already use and signs in with their work account, which becomes theirs at once, with no Owner involved. (AC50)
- **A company server with its own J5 Connect.** On L2 Support Rotation's server, a new engineer signs in, waits, and an Owner lets them in from the Inbox as a Collaborator. When the backup Owner leaves and IT disables their account, the J5 Connect, still answering, stops confirming it. At the first check after a day unconfirmed, the backup Owner is suspended: their laptop, the phone they paired from it and the MCP client they approved are all refused, and every Owner's Inbox asks whether to remove them. An Owner removes them the same afternoon. Had IT disabled the wrong account and turned it back on, the suspension would have lifted at the next check, with nothing to set up again. (AC15, AC16, AC26, AC27, AC31, AC51, AC52, AC56)
- **A company server with no J5 Connect of its own.** A team's server has no managed policy, so its Owner joins the public J5 Connect and it shares as the personal server does. Another company's policy turns J5 Connect off: Settings says the organization turned it off, nobody can be invited, and that company runs its own J5 Connect and changes the policy to name it. (AC8, AC47, AC48)

## History

- 2026-11-28 — defined (Jackson, 2026-11-26 to 2026-11-28): multiplayer needs a J5 Connect and single player doesn't, identity coming first for multiplayer; a server trusts one; an account is a person's sign-in, let in from the waiting room; own devices pair on every server; guest links and outside agents come back through J5 Connect; offboarding by confirmation; reach through an opt-in gateway; managed policy chooses the J5 Connect. The Eng Lead's calls, approved by Jackson on the PR (2026-11-29/30): invitations used by signing in (AC21–AC24), joining by signing in (AC2, AC3), the allow-list (AC9), the push relay's design (AC41–AC45), the policy's key (AC46–AC49, [divergence D52](../upstream.md)) and leaving at startup under a changed policy (AC49) ([record](../../worklog/2026-11-26-j5-connect-design-sessions.md)).
- 2026-11-29 — gateway addresses go on a domain of their own, apart from the one people sign in at, so a page served through a gateway can't get the sign-in domain flagged (AC35; hosting discussion on [#1281](https://github.com/Jacksondr5/j5code/issues/1281)).
- 2026-11-29 — Jackson's review of the definition ([record](../../worklog/2026-11-26-j5-connect-design-sessions.md)). Own-device pairing is dropped, superseding decision D3 of 2026-11-28: a person's further device signs in, and on a server with no J5 Connect the first owner pairs theirs from Connections; AC24 reworded, AC25 retired. Registering a server by hand is an operator's tool, not the product's, so self-registration is the one way to join; AC4 retired. Leaving warns first, naming who will be signed out, and the Owner's device that left stays connected with no sign-in, while a leave forced by policy at startup signs out everyone (AC7, AC49). Matching an account to someone already on the server is for now, while servers move their people, and has one path, a person adding a sign-in to themselves; AC16 reworded, AC17 retired, AC50 added. A lapse suspends the person, with no access until the account is confirmed again, in place of ending their sign-in sessions ([#1305](https://github.com/Jacksondr5/j5code/issues/1305)); AC27, AC29 to AC31 rewritten, AC51 and AC52 added; one Inbox item per server lists everyone suspended there, removing a suspended person's sign-in lifts the suspension, and devices the first owner paired on the server's machine are never suspended (AC56), as the admin design has them. Usage data for J5 Connect ([#1306](https://github.com/Jacksondr5/j5code/issues/1306)); AC53 to AC55 added. Moving people between J5 Connects and retiring the self-added sign-in are Later.
- 2026-11-30 — invitations used by signing in and joining by self-registration are decided, with the rest of the Eng Lead's calls listed on 2026-11-28; AC31 names a device paired from a link before links retired, which a suspension refuses ([People and access](people-and-access.md) AC52) (Jackson, 2026-11-29/30).
- 2026-11-30 — criteria numbers fixed: four criteria added on 2026-11-29 had been renumbered by the formatter into their lists, duplicating AC15 and AC32–AC34. They now carry the numbers the rest of the definitions cite: AC50 (adding a sign-in to yourself), AC51 and AC52 (the suspension Inbox item, and lifting), and AC56 (the server's own machine). No criterion's text changed.
