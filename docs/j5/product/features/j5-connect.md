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

**An account is who a J5 Connect says someone is**, known by that J5 Connect and the id it gives them, never by a name or an email ([People and access](people-and-access.md)). Signing in never makes a person by itself.

**Signing in pairs the device you sign in on.** On a joined server, every device a person uses gets in the same way: they sign in on it. Their first device and their next, the desktop app, a browser and a phone all work alike, and a person signs in on as many devices as they like. An Owner's own pairing stays beside it, as the way back in when sign-in can't help: the server's own machine, a Connections link and `j5 pair --person` ([People and access](people-and-access.md)). What happens to the account depends on what the sign-in carries:

- **An invitation** decides what the account becomes, at the scope and level the Owner chose: an invitation for one person makes it the person it names, and an invitation for many makes it a new person. It pairs nothing by itself. Someone already on the server who opens one never signs in for nothing. On a device already paired as them, the page adds what the invitation grants, or says they're already there, with no sign-in. On a new device, they sign in as themselves.
- **No invitation.** An account that is a person's comes in as that person. One that is no one's waits in the **waiting room** until an Owner lets it in as a new person, or declines.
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
- Joining, leaving, inviting and removing a sign-in from the mobile app, with the rest of sharing on mobile ([#609](https://github.com/Jacksondr5/j5code/issues/609)).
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
16. On web, desktop and the mobile app, an Owner lets a waiting account in as a new person at a scope and level, named as the Owner chooses with the account's name filled in, or declines it. Each decision acts only on a request still waiting, and the first one settles it for every Owner.
17. Retired 2026-11-29: no account is matched to someone already on the server by an Owner; a person adds a sign-in to themselves (AC50).
18. A waiting device opens the server by itself once an Owner lets it in.
19. A declined account is told it was declined and cannot ask again for seven days; a request no Owner answers in seven days runs out, is told so apart from a decline, and can ask again at once.
20. Each person has at most one account and each account at most one person, and a second either way is refused. An Owner can remove a person's sign-in, which ends the devices that signed in with it and keeps the person, with what they reach.

### Invitations

21. An invitation for one person works once. The first account that is no one's and signs in with it becomes that person, under the name the invitation carries and at its scope and level, and the device it signed in on is paired as them. An account that is already a person's signs in as that person: the device is paired as them, and the invitation stays usable. An account that is no one's and signs in with the invitation after it was used is told it was already used.
22. Each account that is no one's and signs in with an invitation for many becomes a person of its own, named from its account, and the device it signed in on is paired as them; when that name is already someone's on the server or the account gives none, the person chooses one at that first sign-in. An account that is already someone's signs in as themselves and joins with what the invitation opens ([People and access](people-and-access.md) AC33).
23. The page an invitation opens names the server, what it opens, the level and the J5 Connect to sign in with, and tells an invitation already used apart from one that has expired or been revoked. An ended invitation offers no sign-in, and a used one offers only signing in as yourself.
24. An invited person's further devices need no invitation: they sign in.

#### Opening an invitation

57. Opening an invitation pairs no device. Signing in with it pairs the device that signed in, and no other.
58. An invitation opened on a device already paired with the server, as a person who isn't suspended, starts no sign-in. When it adds nothing to what that person reaches, because it is for one person, has ended or was used, or opens only what they already reach, the page says only that they're already on the server, and as whom, with a way to open it. When an invitation for many that is still in force adds to what they reach, the page names what it adds, and one button adds it. An unused invitation for one person stays usable either way.
59. An account that is waiting to be let in, or was declined, uses an invitation as any account that is no one's does, and using it settles the waiting request or lifts the decline.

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
52. A suspension lifts by itself at the first check that confirms the account: the person's devices and the MCP clients they approved work again, with no one signing in again or approving anything again. A sign-in by the account, on any device, confirms it too, and lifts the suspension. Removing a suspended person's sign-in (AC20) also lifts it, leaving a person with no account.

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

Every way a person or a device gets into a server is one numbered scenario here, cited as "J5 Connect S4". Follow the charts below to find yours: every box a chart ends in is a scenario. Each scenario gives its starting state and its outcome precisely enough to test.

Unless a scenario says otherwise, it starts from this state. The user is the first owner of a server that runs Billing Migration, Website Redesign and L2 Support Rotation. The server is joined to a J5 Connect, the user has an account there, and no managed policy applies.

A few words carry exact meanings here:

- A device **paired as** someone holds a session on the server as that person, at the scope and level given.
- A person **has a sign-in** when an account is theirs. A device is paired **with no sign-in** when it got in by a link, the CLI or the server's own machine, so nothing that ends a sign-in ends it.
- A **pairing token** is the code a pairing link carries. A sign-in page always offers a quiet way to paste one, which goes as opening the link it came from.

A scenario leaves out **Steps** when opening the link or page is the only step, and **Sees** when the client just opens the server.

### The charts

Find your client first: the desktop app, then a browser, then the mobile app.

**Chart 1: the desktop app**

```mermaid
flowchart TD
  D(["The desktop app"]) --> Dwhere{"Where is the server?"}
  Dwhere -->|"On this machine"| S1["S1: paired as the first owner"]
  Dwhere -->|"Reached over SSH"| S2["S2: paired as the first owner"]
  Dwhere -->|"Reached at an address"| Dhave{"What do you have?"}
  Dhave -->|"A Connections link"| S3["S3: paired as the Owner who made it"]
  Dhave -->|"A link from j5 pair --person"| S34["S34: paired as the Owner it names"]
  Dhave -->|"An invitation link"| S5["S5: it opens in the browser"]
  Dhave -->|"Only the server's address"| Djoined{"Is the server joined to a J5 Connect?"}
  Djoined -->|No| S33["S33: no way in"]
  Djoined -->|Yes| Dpolicy{"Does this machine's policy allow that J5 Connect?"}
  Dpolicy -->|No| S35["S35: sign-in refused"]
  Dpolicy -->|Yes| S4["S4: sign in from the app"]
```

**Chart 2: a browser**

```mermaid
flowchart TD
  B(["A browser"]) --> Bopen{"What does it open?"}
  Bopen -->|"The link the server prints when it starts"| S6["S6: paired as the first owner"]
  Bopen -->|"A Connections link"| S7["S7: paired as the Owner who made it"]
  Bopen -->|"A link from j5 pair --person"| S34b["S34: paired as the Owner it names"]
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
  Mhave -->|"A link from j5 pair --person, scanned"| S34m["S34: paired as the Owner it names"]
  Mhave -->|"An invitation link"| S13["S13: it opens in the phone's browser"]
  Mhave -->|"The server's address"| Mjoined{"Is the server joined to a J5 Connect?"}
  Mjoined -->|No| S33m["S33: no way in"]
  Mjoined -->|Yes| S12["S12: sign in from the app"]
```

S4, S8, S10 and S12 end in a sign-in or an invitation page. From there, every client goes the same way. A device that is already paired with the server follows chart 4, and one that isn't follows chart 5.

**Chart 4: on a paired device**

```mermaid
flowchart TD
  P(["On a device already paired with the server"]) --> Pwhat{"What happens on it?"}
  Pwhat -->|"Its person is suspended"| S27["S27: told why, with Sign in again, which goes to S28"]
  Pwhat -->|"It opens an invitation"| adds{"Is it an invitation for many, still in force, that adds to what its person reaches?"}
  adds -->|No| S24["S24: a message, and nothing changes"]
  adds -->|Yes| S25["S25: one button adds it"]
  Pwhat -->|"Its person adds a sign-in to themselves"| take{"Whose is the account?"}
  take -->|"No one's"| S30["S30: the account becomes theirs"]
  take -->|"Someone else's"| S31["S31: refused"]
```

**Chart 5: signing in on a new device**

```mermaid
flowchart TD
  N(["Signing in on a device that isn't paired"]) --> inv{"Does the sign-in carry an invitation?"}
  inv -->|"Yes, but it has ended"| S23["S23: told it ended"]
  inv -->|"Yes, for one person, and it was used"| S22["S22: sign in with no invitation"]
  inv -->|"Yes, and it is good"| Iacct{"Whose is the account?"}
  Iacct -->|"Already a person's"| S21["S21: paired as them, with what it adds"]
  Iacct -->|"Waiting, or declined"| S26b["S26: becomes the invited person"]
  Iacct -->|"No one's"| kind{"For one person, or for many?"}
  kind -->|"One"| S19["S19: becomes the person it names"]
  kind -->|"Many"| S20["S20: becomes a new person"]
  inv -->|No| acct{"Whose is the account?"}
  acct -->|"A person's"| susp{"Is that person suspended?"}
  susp -->|No| S14["S14: paired as them"]
  susp -->|Yes| S28["S28: confirmed, and paired as them"]
  acct -->|"No one's, but its person is already on the server with no sign-in"| S18["S18: waits, and is told to add a sign-in"]
  acct -->|"No one's, since its person or their sign-in was removed"| S29["S29: waits"]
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
```

S40 and S41 are about reaching a server, not getting into one, so no chart leads to them.

### The desktop app

#### S1. The desktop app on the server's own machine

- **Start:** the user's laptop runs the server inside the desktop app. The server may be joined to a J5 Connect or not.
- **Steps:** the user opens the app.
- **Sees:** the first time, before anyone has used the server, a dialog asking for their name, which can't be skipped. Then the server.
- **Outcome:** the app is paired as the first owner, an Owner at server scope, under the name they gave, with no sign-in. Leaving a J5 Connect doesn't end it, and it is never suspended.
- **Criteria:** AC56; [People and access](people-and-access.md) AC2, AC6.

#### S2. The desktop app adds a server over SSH

- **Start:** the server runs on the user's home machine. The desktop app on their laptop reaches it only over SSH. The server may be joined to a J5 Connect or not.
- **Steps:** the user adds the server over SSH in Add environment. The app runs `j5 auth pairing create` on that machine, with no person.
- **Sees:** the server. Sign-in isn't offered on this route. In Settings › People, Join and Add sign-in are turned off, and say to open the server at its own address.
- **Outcome:** the app is paired as the first owner, an Owner at server scope, with no sign-in. Anyone who can run that command on the machine already has the first owner's trust.
- **Criteria:** AC6, AC10; [People and access](people-and-access.md) AC5; [divergence D36](../upstream.md).

#### S3. The desktop app adds a server with a Connections link

- **Start:** the user is paired in a browser as an Owner, with no sign-in, from the startup link (S6). The desktop app on their laptop doesn't have the server yet. The server may be joined to a J5 Connect or not.
- **Steps:** in the browser, the user makes a pairing link in Settings › Connections. On the laptop, they click the link, which opens the app, or paste it into Add environment.
- **Sees:** the app asks to add the server at that address, then opens it.
- **Outcome:** the app is paired as the Owner whose device made the link, at server scope, with no sign-in. The link works once, for five minutes. Had the browser signed in, the app would inherit that sign-in, and whatever ends it would end the app too.
- **Criteria:** AC13; [People and access](people-and-access.md) AC3, AC5.
- **Criteria:** [People and access](people-and-access.md) AC3, AC5.

#### S4. The desktop app adds a joined server by signing in

- **Start:** a teammate's laptop has the desktop app and no managed policy, and has never reached the server.
- **Steps:** in Add environment, they enter the server's address and choose to sign in. Their system browser opens the J5 Connect. They sign in, and the browser hands them back to the app.
- **Sees:** the app asks to add the server, then opens it. If they have to wait (S15), the browser page waits, and sends them back to the app once they're let in.
- **Outcome:** the app is paired as the person their account is or becomes; S14 to S29 say which. The system browser that carried the sign-in isn't paired.
- **Criteria:** AC10, AC12, AC18, AC57.

#### S5. An invitation link on a computer with the desktop app

- **Start:** a contractor has the desktop app installed, and an invitation for one person made for them.
- **Sees:** for now, the link opens in their browser, at the invitation page (S10). The desktop app isn't involved.
- **Outcome:** signing in there pairs the browser as the contractor (S19). To use the app as well, they add the server there and sign in (S4). That pairs the app as the contractor, with no invitation needed (S14).
- **Criteria:** AC23, AC24, AC57.

### A browser

#### S6. The startup link in a browser

- **Start:** the server runs on a machine with no screen, and nobody has used it yet. It prints a pairing link when it starts.
- **Steps:** the user opens that link in a browser.
- **Sees:** a dialog asking for their name, then the server.
- **Outcome:** the browser is paired as the first owner, an Owner at server scope, with no sign-in. It is never suspended.
- **Criteria:** AC56; [People and access](people-and-access.md) AC2, AC6.

#### S7. A browser opens a Connections link

- **Start:** the user is paired on their laptop as an Owner, with no sign-in. The server may be joined to a J5 Connect or not.
- **Steps:** they make a pairing link in Settings › Connections, and open it in another browser.
- **Outcome:** that browser is paired as the Owner who made the link, at server scope, with no sign-in. Made from a device that signed in, the link would pair it with that sign-in instead, as in S3.
- **Criteria:** AC13; [People and access](people-and-access.md) AC3, AC5.

#### S8. A browser opens a joined server and signs in

- **Start:** a teammate's browser has never reached the server. It opens an address the server registered.
- **Steps:** they sign in at the J5 Connect and come back.
- **Sees:** a page saying "Sign in to" the server, with one button for its J5 Connect and a quieter way to use a pairing token.
- **Outcome:** the browser is paired as the person their account is or becomes; S14 to S29 say which.
- **Criteria:** AC10, AC12, AC57.

#### S9. A browser opens a joined server at an address it didn't register

- **Start:** a teammate opens the server at an address it didn't register when it joined, such as a tailnet name added later.
- **Sees:** a page with no sign-in. It says to open the server at its own address, and still offers a pairing token.
- **Outcome:** nothing is paired.
- **Criteria:** AC10.

#### S10. A browser opens an invitation link

- **Start:** someone has an invitation. Their browser isn't paired with the server. (A paired browser goes to S24 or S25.)
- **Sees:** the invitation page. It names the server, what the invitation opens, the level, and the J5 Connect to sign in with, and has one button to sign in there. An invitation that was used or has ended says so instead (S22, S23).
- **Outcome:** opening it pairs nothing. Signing in pairs this browser; S19 to S22 and S26 say as whom.
- **Criteria:** AC23, AC57.

### The mobile app

#### S11. The mobile app scans a Connections link

- **Start:** the user runs Billing Migration on the desktop app and nothing else. No J5 Connect is involved.
- **Steps:** Settings › Connections on the laptop, or the Welcome page's phone section, shows a pairing link as a code, and the mobile app on the user's phone scans it.
- **Outcome:** the phone is paired as the Owner who made the link, at server scope, with no sign-in. It gets a notification when an agent needs the user.
- **Criteria:** AC41; [People and access](people-and-access.md) AC3; [divergence D40](../upstream.md).

#### S12. The mobile app adds a joined server by signing in

- **Start:** the mobile app on a teammate's phone doesn't have the server.
- **Steps:** they add the server's address and sign in. A browser opens inside the app, they sign in at the J5 Connect, and it hands them back to the app.
- **Outcome:** the app is paired as the person their account is or becomes; S14 to S29 say which. It gets notifications for the threads that person reaches.
- **Criteria:** AC10, AC12, AC41, AC42, AC57.

#### S13. An invitation link opened on a phone

- **Start:** a friend gets an invitation for one person, made for them, on their phone. Their account is no one's, and the phone's browser isn't paired.
- **Sees:** the link opens in the phone's browser, at the invitation page (S10).
- **Outcome:** signing in there pairs the phone's browser as the person the invitation makes (S19). The mobile app is then added by signing in, with no invitation (S12, S14).
- **Criteria:** AC23, AC24, AC57.

### What signing in does

These hold on every client. "The device" is the one that signed in.

#### S14. An account that is already a person's signs in

- **Start:** a teammate is a Collaborator on Website Redesign, with a sign-in. One of their devices isn't paired.
- **Steps:** they sign in on it, with no invitation.
- **Outcome:** the device is paired as the teammate, a Collaborator on Website Redesign. No Owner is asked. The sign-in confirms the account. Whatever ends the teammate's sign-in ends this device too, and any device paired from it.
- **Criteria:** AC12, AC13, AC24; [People and access](people-and-access.md) AC3.

#### S15. An account that is no one's waits, and an Owner lets it in

- **Start:** a new engineer's account is no one's. They have no invitation.
- **Steps:** they sign in. An Owner lets them in from the Inbox, as a Collaborator on L2 Support Rotation.
- **Sees:** a page saying they're waiting for an owner of the server, and naming the account. Every Owner gets one Inbox item, counted on their bell, and a row under People › Waiting to be let in. Once they're let in, the page opens the server by itself, or hands back to the app that started the sign-in.
- **Outcome:** a new person, named from the account unless the Owner chose another name, a Collaborator on L2 Support Rotation. The device that waited is paired as them. The first Owner to decide settles the request for every Owner.
- **Criteria:** AC15, AC16, AC18; [Inbox](inbox.md) AC26, AC27.

#### S16. An Owner declines

- **Start:** a new engineer's account is no one's, and its request is waiting to be let in (S15).
- **Steps:** an Owner declines. Later that week, the engineer signs in again.
- **Sees:** a page saying an owner of the server declined, with the date the account can ask again.
- **Outcome:** no person, and nothing paired. For seven days, signing in again only shows the decline, and asks no Owner. An invitation still works (S26).
- **Criteria:** AC16, AC19, AC59.

#### S17. Nobody answers for seven days

- **Start:** a new engineer's account is no one's, and its request is waiting to be let in (S15).
- **Steps:** no Owner decides for seven days.
- **Sees:** a page saying the request ran out, and when it was made. It reads differently from a decline, and the account can ask again at once.
- **Outcome:** nothing paired. Asking again files a new request.
- **Criteria:** AC19.

#### S18. Someone already on the server, with no sign-in, signs in on a new device

- **Start:** an engineer came in by a link before the server joined a J5 Connect, and has no sign-in. Their new laptop isn't paired.
- **Steps:** they sign in on the new laptop.
- **Sees:** the waiting page, which also says that someone already on the server adds a sign-in from a device they already use.
- **Outcome:** nothing paired, and no person made. Owners see an ordinary waiting request. Once the engineer adds the sign-in from their old laptop (S30), signing in on the new one pairs it as them (S14).
- **Criteria:** AC15, AC50.

### With an invitation

#### S19. An invitation for one person

- **Start:** an Owner made a seven-day invitation for one person, named Sam, as a Collaborator on Website Redesign. Sam's account is no one's, and Sam's browser isn't paired.
- **Steps:** Sam opens it and signs in.
- **Outcome:** Sam's account becomes a new person named Sam, a Collaborator on Website Redesign. The browser is paired as Sam. No one waits, and no Owner is asked. The invitation is used, and leaves the Owners' list. Sam's phone needs no second invitation: Sam signs in there too (S12, S14).
- **Criteria:** AC21, AC24, AC57; [People and access](people-and-access.md) AC31, AC32.

#### S20. An invitation for many

- **Start:** an Owner made a thirty-day invitation for many, as a Viewer on one thread in Billing Migration. A colleague's account is no one's.
- **Steps:** the colleague opens it and signs in.
- **Outcome:** a new person, named from the account, a Viewer on that thread. The device is paired as them. If that name is taken, or the account gives none, they choose a name before coming in. The invitation stays usable for the next person until it expires or is revoked.
- **Criteria:** AC22, AC57; [People and access](people-and-access.md) AC40, AC41.

#### S21. An invitation opened on a new device by someone already on the server

- **Start:** a teammate is a Collaborator on Website Redesign, with a sign-in. Their new laptop isn't paired. They open either:
  - (a) an invitation for one person, made for someone else; or
  - (b) an invitation for many, as a Viewer on a Billing Migration thread.
- **Steps:** they sign in, once.
- **Outcome:** the laptop is paired as the teammate.
  - (a) Their access is unchanged, and the invitation stays usable for the person it names.
  - (b) They also reach that Billing Migration thread as a Viewer. A higher level they already hold there stays.
- **Criteria:** AC21, AC22, AC57; [People and access](people-and-access.md) AC33.

#### S22. An invitation for one person that was already used

- **Start:** Sam used an invitation (S19). Later, the link is opened on a device that isn't paired, and either:
  - (a) Sam presses the button and signs in;
  - (b) someone else presses it and signs in; or
  - (c) an account that is no one's had started signing in with the invitation before Sam used it, and finishes after.
- **Sees:** in (a) and (b), a page saying the invitation was already used. Its only button signs in with no invitation.
- **Outcome:**
  - (a) The device is paired as Sam (S14).
  - (b) They go as if they had no invitation (S14 or S15).
  - (c) They're told it was already used. Nothing is paired, and no request is filed.
- **Criteria:** AC21, AC23.

#### S23. An invitation that has ended

- **Start:** the invitation expired, was revoked, or opened something since deleted, or the server left its J5 Connect.
- **Sees:** a page saying the invitation has ended, and to ask an owner for a new one. It has no sign-in button.
- **Outcome:** nothing paired, and no request filed.
- **Criteria:** AC7, AC23; [People and access](people-and-access.md) AC39.

#### S24. An invitation on a device already paired, when it adds nothing

- **Start:** a teammate's browser is paired as them, a Collaborator on Website Redesign. They open one of:
  - (a) an unused invitation for one person;
  - (b) an invitation for many to a Website Redesign thread; or
  - (c) an invitation that was used or has ended.
- **Sees:** a page saying they're already on the server as the teammate, with a button to open it. No sign-in starts.
- **Outcome:** nothing changes. In (a), the invitation stays usable for the person it names.
- **Criteria:** AC58.

#### S25. An invitation for many on a device already paired, when it adds something

- **Start:** as S24, with an invitation for many as a Viewer on a Billing Migration thread the teammate doesn't reach.
- **Sees:** a page naming what the invitation adds, with one button to add it. No sign-in starts.
- **Outcome:** the teammate also reaches that thread as a Viewer. The browser stays paired as them.
- **Criteria:** AC58; [People and access](people-and-access.md) AC33.

#### S26. An invitation used by an account that is waiting or was declined

- **Start:** a contractor's account is waiting to be let in (S15), or was declined three days ago (S16). An Owner sends them either:
  - (a) an invitation for one person, as a Viewer on L2 Support Rotation; or
  - (b) an invitation for many, as a Viewer on a Billing Migration thread.
- **Steps:** they open it and sign in.
- **Outcome:** their waiting request leaves every Owner's Inbox and the People page, and the decline no longer applies.
  - (a) As in S19, they become the person it names, a Viewer on L2 Support Rotation, and the device is paired as them.
  - (b) As in S20, they become a new person named from the account, a Viewer on that thread, and the device is paired as them.
- **Criteria:** AC21, AC59; [Inbox](inbox.md) AC26.

### Suspension and removal

#### S27. A suspended person's devices

- **Start:** the backup Owner on L2 Support Rotation's server leaves the company, and IT disables their account. The J5 Connect keeps answering, and stops confirming it. At the first answered check after the account has gone a day unconfirmed, the backup Owner is suspended.
- **Steps:** (a) none, while they're suspended. Then either:
  - (b) an Owner removes them that afternoon; or
  - (c) IT finds it disabled the wrong account, and turns it back on.
- **Sees:** while suspended, each of their devices is refused, and shows a page saying the server couldn't confirm their account and since when, with Sign in again (S28). Every Owner's Inbox has one item listing them, with Remove.
- **Outcome:**
  - (a) While suspended, their laptop, the phone they paired from it and the MCP client they approved are all refused, and their sessions and approvals stay. Devices the first owner paired on the server's own machine are never suspended.
  - (b) Removing them ends every one of their devices, and the Inbox item goes.
  - (c) The next check confirms the account and lifts the suspension: their devices and MCP client work again, with nothing to set up again, and the Inbox item goes.
- **Criteria:** AC26, AC27, AC31, AC51, AC52, AC56.

#### S28. A suspended person signs in

- **Start:** a teammate, a Collaborator on Website Redesign, was suspended after the J5 Connect's token endpoint gave no answer for a day. It answers again.
- **Steps:** the teammate signs in on a new device, or presses Sign in again on a paired one.
- **Outcome:** the sign-in confirms the account, and the suspension lifts. The device is paired as the teammate, a Collaborator on Website Redesign, and their other devices and MCP clients work again. If the J5 Connect refuses the sign-in, because the account is disabled, nothing changes.
- **Criteria:** AC12, AC52.

#### S29. An account signs in after its person, or its sign-in, was removed

- **Start:** either:
  - (a) an Owner removed a contractor altogether; or
  - (b) an Owner removed a teammate's sign-in, and kept the teammate.
- **Steps:** that account signs in on a device.
- **Outcome:** the account is no one's, so it waits (S15). Nothing says it was removed.
  - (a) If let in, they become a new person.
  - (b) The teammate's devices paired with no sign-in keep working, and from one of them they can add the sign-in back (S30).
- **Criteria:** AC15, AC20; [People and access](people-and-access.md) AC49.

### Someone already on the server

#### S30. Someone already on the server adds a sign-in

- **Start:** L2 Support Rotation's server had people who came in by links before it joined the company's J5 Connect. An engineer is a Collaborator there with no sign-in, on the laptop they already use.
- **Steps:** on their own row in Settings › People, they choose Add sign-in, sign in with their work account, and come back.
- **Outcome:** the account is the engineer's, with no Owner involved. The laptop stays paired as them. Their next device signs in (S14).
- **Criteria:** AC50.

#### S31. The sign-in they add is someone else's

- **Start:** as S30, but the account the engineer signs in with is already another person's.
- **Sees:** a message that the account is already that person's sign-in.
- **Outcome:** nothing changes, and the engineer still has no sign-in.
- **Criteria:** AC20, AC50.

### Joining, leaving, policy and guests

#### S32. An Owner joins the server to a J5 Connect

- **Start:** the server is joined to none, and no managed policy applies. The user opens it in a browser at its tailnet address.
- **Steps:** in Settings › People, the address starts on the public J5 Connect. The user chooses Sign in to join, and signs in there.
- **Outcome:** if that J5 Connect lets the account add servers, the server registers itself with every address people reach it at, and is joined. The account becomes the user's sign-in, so their next device signs in (S14) and never waits. If it doesn't, the server stays as it was, and says that J5 Connect, by name, doesn't let that account add servers.
- **Criteria:** AC1, AC2, AC3, AC9, AC48.

#### S33. A server joined to no J5 Connect lets no one new in

- **Start:** the server is joined to no J5 Connect, either because no Owner has joined one, or because a managed policy turns J5 Connect off. A friend would like in.
- **Sees:** wherever the user would share, the server says to join a J5 Connect, and makes no invitation and no guest link. Under a policy, Settings says the organization turned J5 Connect off. The friend's browser, at the server's address, gets only a pairing-token form.
- **Outcome:** nothing is paired. The server refuses any request to make an invitation or a guest link.
- **Criteria:** AC8, AC32, AC47; [People and access](people-and-access.md) AC34.

#### S34. An Owner pairs a new device from the server's own machine with `j5 pair --person`

- **Start:** the user's only signed-in laptop is wiped while the company's J5 Connect is down.
- **Steps:** on the server's own machine, the user runs `j5 pair --person` with their own name, and opens the link on the new laptop, in any client.
- **Outcome:** the new laptop is paired as the user, an Owner at server scope, with no sign-in. Leaving a J5 Connect doesn't end it. Run with a Collaborator's name, the command refuses and lists the Owners.
- **Criteria:** [People and access](people-and-access.md) AC4.

#### S35. The desktop app, under a policy that doesn't allow the server's J5 Connect

- **Start:** the server is joined to the public J5 Connect. A teammate's work laptop has a managed policy that either:
  - (a) names the company's own J5 Connect; or
  - (b) turns J5 Connect off.
- **Steps:** in the desktop app's Add environment, they choose to sign in.
- **Sees:** a message, which Join and Add sign-in show too:
  - (a) their organization doesn't allow signing in through the server's J5 Connect, which it names;
  - (b) their organization turned off signing in through a J5 Connect.
- **Outcome:** nothing is paired. A browser and the mobile app read no machine policy, so this is the desktop app's alone; the mobile app follows the server's policy.
- **Criteria:** AC46, AC47.

#### S36. The server leaves its J5 Connect

- **Start:** the user and two teammates sign in through the J5 Connect. The user signed in on their laptop, and paired their phone from it. One invitation is open, and one account is waiting.
- **Steps:** on the laptop, the user chooses Leave, and confirms.
- **Sees:** before confirming, a warning that names the two teammates and the user as the people signed out, and says the waiting request is dropped and the invitation ends.
- **Outcome:**
  - The laptop stays connected as the user, an Owner, with no sign-in.
  - Every other device that signed in, or was paired from one that did, is signed out and told the server left its J5 Connect. That includes the user's phone and the teammates' devices.
  - The waiting request is dropped, the invitation ends, every guest link is revoked, and every account is cleared, which lifts any suspension.
  - Everyone keeps their level, and the People page shows them with no sign-in.
  - Devices paired with no sign-in stay: from the startup link, the desktop app on the server's machine, a Connections link or `j5 pair --person`.
  - Until the server joins again, no one new gets in (S33). After it joins, a teammate whose devices all ended has no sign-in and no paired device to add one from. Their sign-in waits (S18), and an Owner can only let them in as a new person.
- **Criteria:** AC7, AC8.

#### S37. The server starts under a policy that doesn't allow its J5 Connect

- **Start:** as S36, and the company changes its managed policy to name another J5 Connect, or to turn J5 Connect off.
- **Steps:** the server restarts.
- **Outcome:** the server leaves its J5 Connect as in S36, except that no device stays. Every device that signed in through it, or was paired from one that did, is signed out, the user's laptop included. Settings says it left because the organization's policy doesn't allow that J5 Connect. Devices the first owner paired on the server's own machine still get in (S1, S6).
- **Criteria:** AC49, AC56.

#### S38. A person leaves the server and comes back

- **Start:** a Collaborator on Website Redesign, at project scope only, with a sign-in.
- **Steps:** they leave Website Redesign from their own row on the People page.
- **Outcome:** they're still a person, with their sign-in. Their devices stay paired, and show "Nothing is shared with you". To come back, an Owner gives them a level again from their row, or they open an invitation for many, which adds what it opens (S21, S25). An invitation for one person doesn't bring back someone already on the server.
- **Criteria:** [People and access](people-and-access.md) AC30, AC33, AC35, AC48.

#### S39. A guest follows a guest link

- **Start:** the server is joined to the public J5 Connect, with its gateway on as its guest address. The user wants a friend's eyes on one Website Redesign thread.
- **Steps:** the user shares the thread with a guest, and sends the friend the link. The friend opens it in a browser.
- **Outcome:** no person is made, and nothing is paired. The friend's browser follows that one thread. It proposes messages, which anyone who can write to the thread sends or dismisses; the user sends one of the friend's suggestions on. The link ends when the user stops sharing, after 24 hours, or when the guest address goes.
- **Criteria:** AC32, AC33, AC34.

### Reach

#### S40. A home server gets a gateway address

- **Start:** the user's home server runs Website Redesign. They want to check on it from outside the home network, and let a hosted agent reach it.
- **Steps:** the user opens it in a browser at its tailnet address, joins the public J5 Connect by signing in (S32), and turns the gateway on.
- **Outcome:** the server gets one gateway address, which carries sign-in, WebSockets and streaming as its own address does. Setting up the hosted agent copies the gateway address. Turning the gateway off ends that address.
- **Criteria:** AC2, AC3, AC6, AC35, AC36, AC40.

#### S41. A corporate laptop is reached only through the company's gateway

- **Start:** the user's work laptop runs the desktop app, and nothing on the corporate network can reach a laptop. The company's managed policy names its own J5 Connect, which has its gateway turned on.
- **Outcome:** a coworker reaches a thread on the laptop only through the company J5 Connect's gateway. The public J5 Connect is never offered. Whether someone outside the company can open a guest link there is up to the company gateway's own network access control.
- **Criteria:** AC38, AC46.

## History

- 2026-11-28 — defined (Jackson, 2026-11-26 to 2026-11-28): multiplayer needs a J5 Connect and single player doesn't, identity coming first for multiplayer; a server trusts one; an account is a person's sign-in, let in from the waiting room; own devices pair on every server; guest links and outside agents come back through J5 Connect; offboarding by confirmation; reach through an opt-in gateway; managed policy chooses the J5 Connect. The Eng Lead's calls, approved by Jackson on the PR (2026-11-29/30): invitations used by signing in (AC21–AC24), joining by signing in (AC2, AC3), the allow-list (AC9), the push relay's design (AC41–AC45), the policy's key (AC46–AC49, [divergence D52](../upstream.md)) and leaving at startup under a changed policy (AC49) ([record](../../worklog/2026-11-26-j5-connect-design-sessions.md)).
- 2026-11-29 — gateway addresses go on a domain of their own, apart from the one people sign in at, so a page served through a gateway can't get the sign-in domain flagged (AC35; hosting discussion on [#1281](https://github.com/Jacksondr5/j5code/issues/1281)).
- 2026-11-29 — Jackson's review of the definition ([record](../../worklog/2026-11-26-j5-connect-design-sessions.md)). Own-device pairing is dropped, superseding decision D3 of 2026-11-28: a person's further device signs in, and on a server with no J5 Connect the first owner pairs theirs from Connections; AC24 reworded, AC25 retired. Registering a server by hand is an operator's tool, not the product's, so self-registration is the one way to join; AC4 retired. Leaving warns first, naming who will be signed out, and the Owner's device that left stays connected with no sign-in, while a leave forced by policy at startup signs out everyone (AC7, AC49). Matching an account to someone already on the server is for now, while servers move their people, and has one path, a person adding a sign-in to themselves; AC16 reworded, AC17 retired, AC50 added. A lapse suspends the person, with no access until the account is confirmed again, in place of ending their sign-in sessions ([#1305](https://github.com/Jacksondr5/j5code/issues/1305)); AC27, AC29 to AC31 rewritten, AC51 and AC52 added; one Inbox item per server lists everyone suspended there, removing a suspended person's sign-in lifts the suspension, and devices the first owner paired on the server's machine are never suspended (AC56), as the admin design has them. Usage data for J5 Connect ([#1306](https://github.com/Jacksondr5/j5code/issues/1306)); AC53 to AC55 added. Moving people between J5 Connects and retiring the self-added sign-in are Later.
- 2026-11-30 — invitations used by signing in and joining by self-registration are decided, with the rest of the Eng Lead's calls listed on 2026-11-28; AC31 names a device paired from a link before links retired, which a suspension refuses ([People and access](people-and-access.md) AC52) (Jackson, 2026-11-29/30).
- 2026-11-30 — criteria numbers fixed: four criteria added on 2026-11-29 had been renumbered by the formatter into their lists, duplicating AC15 and AC32–AC34. They now carry the numbers the rest of the definitions cite: AC50 (adding a sign-in to yourself), AC51 and AC52 (the suspension Inbox item, and lifting), and AC56 (the server's own machine). No criterion's text changed.
- 2026-12-04 — the ways in, as numbered scenarios S1 to S41 with decision charts, in place of the worked examples, and cover what those did (Jackson, 2026-12-04; [record](../../worklog/2026-12-04-j5-connect-ways-in.md)). Signing in pairs the device you sign in on, the same way on every client. An invitation decides what the account becomes and pairs nothing by itself, and someone who is already a person and opens one is never sent through a sign-in that leads nowhere new. The Definition's ways in reworded; AC21 to AC23 rewritten; AC52 says a sign-in confirms the account too; AC57 to AC59 added; [People and access](people-and-access.md) AC32 names the one invitation used without signing in.
