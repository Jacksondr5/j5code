---
title: "Push"
kind: definition
---

# Push

## Problem

A person who runs many agents is often away from the screen. An agent that needs that person then waits until the person looks ([problems](../problems.md): Human attention is scarce and gets lost). A phone notification tells the person at once. Upstream's phone notifications reach the mobile app only through T3 Connect, which J5 doesn't ship ([divergence D40](../upstream.md)).

## Definition

**Push** is how a server tells a person's phone that something needs that person.

Phone notifications go through J5's **push relay**. The push relay is a small service that J5 runs beside the public [J5 Connect](j5-connect.md). J5 runs the relay because only an app's publisher can push to that app.

**Push works with or without a J5 Connect.** Any server can use the relay, whether the server is joined to a J5 Connect or not.

**What a notification carries, and to whom.**

- A server notifies only people who reach the thread.
- Notifications are encrypted for the phone.
- The relay stores none of the notifications' contents.
- A company's servers send the relay ciphertext, push addresses and timing, and that is all.

The push design comes from [divergence D40](../upstream.md).

### What it is not

- **Not part of J5 Connect.** A server needs no J5 Connect to notify a phone.
- **Not the Inbox.** The [Inbox](inbox.md) holds the asks addressed to a person. Push tells the person's phone that something needs that person.
- **Not a relay between servers.** Messages between servers travel as [cross-device](../cross-device.md) defines.

### Later

This item is set aside on purpose. The item is tracked in the issue it links. The item leaves this list when the definition takes the item in.

- Thread titles in Live Activities, encrypted for the phone ([#1266](https://github.com/Jacksondr5/j5code/issues/1266)).

## Acceptance criteria

### Notifications

1. A phone receives notifications from every server the phone is paired with or signed in to, through J5's push relay, whether or not the server has joined a J5 Connect.
2. A server notifies a person only about threads that person reaches.

### Push addresses and encryption

3. Each phone gets a sealed push address from the relay.
4. A notification is encrypted for the phone.

### Live Activities

5. A phone shows one Live Activity per server, with generic status and no thread titles.

### What a notification covers

6. When a server notifies a person about what needs that person, what needs that person includes the Inbox asks addressed to that person.

### A phone's push address

7. A phone gives its sealed push address to each server.
8. Whoever holds a phone's push address can push only to that phone.
9. Signing out of a server, or revoking the device there, drops the push address.
10. A phone can replace its push address.

### The relay, and a notification the phone can't read

11. The relay stores no notification contents and no tokens.
12. A phone that cannot decrypt a notification shows generic text.

## Scenarios

- **A phone, and no J5 Connect.** The user runs Billing Migration on the desktop app and nothing else. The server is joined to no J5 Connect. The user pairs the mobile app on the user's phone by scanning a Connections code ([J5 Connect](j5-connect.md) S11). Later, an agent in Billing Migration asks the user a question. The phone gets a notification. (AC1, AC3, AC6, AC7)
- **Only the threads a person reaches.** A teammate is a Collaborator on Website Redesign, reaches nothing else, and signs in on the mobile app ([J5 Connect](j5-connect.md) S12). An agent in Website Redesign asks the teammate a question, and the teammate's phone gets a notification. An agent in L2 Support Rotation needs someone, and the teammate's phone gets nothing. (AC1, AC2)
- **What the relay sees.** A company's server runs L2 Support Rotation and notifies an engineer's phone. The relay gets ciphertext, the phone's push address and the timing, and nothing else. The relay stores no contents. The phone decrypts the notification and shows the notification's text. A phone that can't decrypt the notification shows generic text. (AC4, AC11, AC12)
- **Signing out.** The engineer signs out of the server on the phone. The server drops the phone's push address. The phone gets no more notifications from that server. (AC9)

## History

- 2026-12-05 — defined, moved out of [J5 Connect](j5-connect.md), where AC1 to AC5 were J5 Connect AC41 to AC45 and AC6 to AC12 were J5 Connect AC154 to AC160; the meaning is unchanged (Jackson, 2026-12-05; [record](../../worklog/2026-12-05-j5-connect-names-and-push.md)).
