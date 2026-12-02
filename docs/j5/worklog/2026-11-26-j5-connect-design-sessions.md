---
title: "J5 Connect design sessions (2026-11-26 to 2026-11-29)"
kind: record
---

# J5 Connect design sessions (2026-11-26 to 2026-11-29)

Over three days, and in Jackson's review of the docs on the fourth, Jackson and the Eng Lead for J5 Connect worked out how people sign in to J5 servers, and what that means for sharing, guests, push and reach. The outcome is written into [J5 Connect](../product/features/j5-connect.md), [People and access](../product/features/people-and-access.md), [Shared server](../product/features/shared-server.md), [Shared conversations](../product/features/shared-conversations.md), [cross-device](../product/cross-device.md) and divergences D33, D36, D40, D52 and D53 in [J5 and upstream](../product/upstream.md). This record is the story. The working documents were project artifacts: a research report, a design that reached draft 5, a use-cases page, and the admin UX draft.

## What prompted it

Multiplayer worked inside a corporate network, but every device a coworker used needed a link from an Owner, and a browser was signed out at 30 days however often it was used. Jackson's first thought was to run upstream's T3 Connect inside the company network, so that coworkers could "log into Connect again" instead of being sent codes (#725).

## 2026-11-26: research, and the direction

Two researchers, one on Opus 5.5 and one on GPT 6.2 Sol, took the same questions without seeing each other's work, and the Eng Lead checked every place they differed against the code. Both reached the same answer:

- **T3 Connect is the wrong vehicle.** It links a server to exactly one account, and linking to a second revokes the first, which upstream chose deliberately. A device that arrives through it carries no person, so a coworker who logged in would see nothing of the server, or would be the owner. Its relay runs on upstream's hosted vendors and can't run on a company's own machines.
- **What was missing was identity, not transport.** Coworkers already reached the server over the company's private access. What they needed was to sign in once with the company's identity provider and be known as their J5 person on every device.
- **Two smaller fixes** would remove much of the pain sooner: a person adding their own next device without an Owner, and upstream's fix for browser sessions that end at 30 days while in use (pingdotgg/t3code#42214), which a tester confirmed that day.

Jackson then set the direction: a self-hostable **J5 Connect** owns identity, each server trusts one and keeps every decision about who reaches what, and each server points at its company's J5 Connect or a public one. Dex does the sign-in, configured by J5, so J5 writes no sign-in code. J5 runs the public one, which is also how it is tested.

## 2026-11-27: the design, a live test, and offboarding

Opus 5.5 and Sol 6.2 reviewed the first draft independently, and the second fixed the blockers they found. Jackson answered the second draft and the review of the server build (#1257) the same day. The container image (#1256) merged.

A live test ran Dex 2.46.1 against a second Dex standing in for a company's identity provider. Deleting or revoking the upstream user made the next refresh fail, but an outage of the upstream provider gave the identical error, and with Dex's own sessions turned on, a deleted user still refreshed. Dex on SQLite also blocked on a refresh, which is why the image uses Postgres. So a single refused refresh can't tell "this person left" from "the identity provider is down", and the design stopped trying to: an account is confirmed, or after a day it lapses. The image sets the Dex options this depends on (sessions off, refresh tokens asked for upstream, no reuse window) and its tests check them.

From the #1257 review, Jackson ruled:

- **A device paired from a signed-in device inherits its sign-in**, so offboarding reaches a phone paired from a signed-in laptop.
- **The lapse check waits until J5 Connect answers.** A laptop that wakes before its network is up must not sign everyone out. A server acts only in a check J5 Connect answered, or after a day of checks with no answer, so a disabled account keeps access for up to two days in the worst case, where the earlier draft had a flat day.

Draft 5 also settled that a lapse ends only the sessions that came from sign-in, that a refresh must carry a verified ID token, and that the issuer and its endpoints must use HTTPS. The follow-ups (#1261) and live management of a J5 Connect's clients (#1264) merged after.

## 2026-11-28: the rule and the doors

A draft docs PR (#1262) described sign-in beside links. Reviewing it, Jackson asked whether links should be retired once sign-in works (#1263), and the session that followed set out every case J5 has to serve, from one laptop to a company server with its own J5 Connect, and decided which door each uses.

- **The rule: multiplayer needs J5 Connect; single player doesn't.** A server joined to no J5 Connect doesn't share, and says to join one. One person on their own server needs nothing.
- **Your own devices pair by QR**, from a device you are already on, on every server, with or without a J5 Connect.
- **Links for people are retired**, settling #1263. What stays is the first owner's own pairing, a person pairing their own device, and the links agents, servers and MCP clients use, which are not people's. Retiring them is the last change, after J5 Connect works end to end.
- **Guest links come back, only on a server joined to a J5 Connect**, at its company network address or the public J5 Connect's gateway.
- **A company's managed policy chooses the J5 Connect** for servers and clients alike: a company issuer locks to it, "disabled" means none and so no sharing, and with no policy the Owner chooses and the public one is offered.
- **A corporate laptop shares only with coworkers, through a company J5 Connect's gateway.** An outside friend is not supported, since nothing on the network reaches a laptop.
- **A corporate server with no J5 Connect of its own** uses the public one if its policy allows it, and otherwise doesn't share until the company runs its own.
- **Stable releases wait for J5 Connect to be complete**: self-registration, the public J5 Connect running, the admin screens, mobile sign-in, and retiring links last. Nothing ships early just to cut a stable.

Two calls stayed proposals from the Eng Lead until the docs were approved: that another person comes in by an **invitation used by signing in**, and that a server joins by **self-registration**, its Owner signing in at the J5 Connect, which decides under its own policy whether that account may add servers.

The admin screens built for #1258 were held for a redesign that day. In its second draft Jackson settled the words people read ("owner" lowercase in sentences, and "signs in as" and "Remove sign-in" rather than bind and unbind), that the Owner who joins keeps that account as their own sign-in, that the waiting page opens the server by itself, and that a declined request and one that ran out are told apart, a decline keeping seven quiet days. Because those screens were still being designed, the definitions say what each step does and leave the screens to the user guide that follows them.

## 2026-11-29: Jackson's review of the docs

Jackson read the J5 Connect definition on the docs PR (#1268), left seven comments, and decided each with the Eng Lead the same day.

- **Own-device pairing is dropped**, superseding the 11-28 decision on adding your own device by QR. He asked why a person would need it when they can just sign in. On a joined server, everyone signs in; on a server with no J5 Connect the only person is the first owner, who pairs with upstream's Connections link, which already records a device as its creator's. The issue for it, #1274, was closed as not planned.
- **Registering a server by hand leaves the product.** Self-registration is the one way to join; the client id and secret path stays an operator's tool, for bootstrap and recovery.
- **The HTTPS check stays.** It is already built, keeps the client secret and tokens off plain HTTP, and allows loopback only for local tests.
- **Leaving warns first**, naming who will be signed out, and the Owner's device that clicked Leave stays connected, with no sign-in. A leave forced by a changed policy at startup still signs everyone out.
- **Moving people from one J5 Connect to another**, such as from the public one to a company's, is a later initiative (#1307).
- **Matching an account to someone already on a server is temporary.** It matters only while servers move their people onto J5 Connect, and goes once they have (#1308). It has one path: the person adds a sign-in to themselves from a device they already use, with no Owner route. He also asked for usage data, to see how J5 Connect is used and how many servers still have people to move (#1306).
- **A lapse suspends instead of ending sessions**, since ending them is destructive (#1305). A suspended person has no access, their MCP clients are refused rather than revoked, and Owners are asked whether to remove them; the suspension lifts by itself once the account is confirmed. The admin design added that devices the first owner paired on the server's own machine are never suspended, so the machine is always a way back in, and that removing a suspended person's sign-in lifts the suspension.

## Settled on the docs PR

- **What happens to a person's existing link-paired devices when links retire, and whether leaving a J5 Connect ends them.** The options were: they keep working until the person has an account, then fall under offboarding; they keep working until their session lapses after 30 days unused; or they end at the release that retires links. Jackson chose the first on 2026-11-29/30. Such a device keeps working, falls under its person's offboarding once they add a sign-in, and isn't ended by leaving a J5 Connect, since the server keeps its people.
- **How someone already on a server gets an account**: settled on 2026-11-29, above.
- **The Eng Lead's proposals**, invitations used by signing in and joining by self-registration, became decisions with Jackson's approval of the docs PR, 2026-11-29/30, together with the other calls the register and definitions had marked for his approval.
