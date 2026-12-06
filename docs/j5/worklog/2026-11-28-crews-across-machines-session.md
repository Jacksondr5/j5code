---
title: "Crew seats on another machine (2026-11-27 to 2026-11-28)"
kind: record
---

# Crew seats on another machine (2026-11-27 to 2026-11-28)

Jackson and the Eng Lead for #953 worked out how a Captain seats a Crew member on another J5 machine. The outcome is written into [Crews](../product/features/crews.md) (Seats on another machine, AC8, AC12, AC13, AC17, AC19, AC21, AC31–AC39 and four scenarios), [Playbooks](../product/features/playbooks.md) (AC5), [cross-device](../product/cross-device.md) (AC27, AC28, AC49, AC50), the [persona contract](../product/agent-personas/index.md#personas-on-another-machine), and divergences D1 and D46 in [J5 and upstream](../product/upstream.md). This record is the story. The working document was a project artifact, a design note that reached its third version.

## What prompted it

Crews across machines had been Later since 2026-11-07. Once a Peer Agent could start on a linked machine (#956) and a delegate could take a persona there (#957), the question was what a Crew seat there would need. A first reading of the code, on 2026-11-27, found that Crew data and rules assumed every seat was a local thread, in two ways:

- **The Captain's server read its seats locally.** Stop, archive, restore, settle, failure notices, playbook hand-offs and Fleet all looked the seat up on the Captain's own server. A seat elsewhere was reported as never created, skipped, or unknown, and its playbook steps went to the Captain without a word.
- **The seat rules were enforced on the seat's own server, through Crew membership.** A seat on another machine had no membership there, so nothing stopped it from spawning agents or starting Crews, and it kept its native question tools.

## What the rules were written for

`cross-device.md` says authority never replicates and views merge in the client. Jackson ruled that this was written for one client combining views from several servers, not for two servers sharing work, so it does not bind this case. The Crew rules could change where a sensible design needed them to.

## Looking at upstream

- **Load balancing offered nothing.** Upstream's load balancing turned out to be only a placement check made when a draft is first sent (`packages/client-runtime/src/load-balancing.ts`). It decides nothing about who controls a thread afterwards.
- **Upstream's remote `delegate_task` became the model** (`apps/server/src/peer/RemoteDelegation.ts`). The host owns an ordinary thread. The parent keeps a pointer (`OrchestrationV2RemoteTaskChild`) and a durable follower that waits on the host and survives restarts. Control goes through the host's tools, and an owed stop is sent until it lands.

## Decisions

- **Authority.** The Captain sees and controls its seats. The host, the machine a seat runs on, is the top authority over the agents on it, and controls them after an un-pair.
- **Where J5 differs from the remote delegate, on purpose.**
  - A seat lasts across assignments, where a delegate is one task, so its follower tracks the seat's state continuously instead of finishing with one run.
  - The host enforces the seat rules from a seat record it holds.
  - Each act on a seat goes through a small J5 peer tool that runs the same Crew code the Captain's server runs for a local seat. "One implementation per action," Jackson said, rather than a remote copy of each.
  - When a link ends, the host archives the seats instead of leaving them, so no agent is orphaned.
- **The launch is J5's own, not `t3_thread_launch`.** J5 keeps threads that carry upstream's `delegatedFrom` out of agent-to-agent messaging on purpose. A seat launched that way couldn't message, and undoing that would cost more fork. The seat launch uses the link session #956 uses.
- **Personas travel with the call.** Persona instructions are read from a pinned snapshot at each run start, so a definition sent with the call and pinned on the host works without the host's library: "that holds up," Jackson said. The change is to the host's shared persona pick, so it covers #956's remote spawn and #957's remote `delegate_task` too. The host still resolves model, sandbox and limits under its own rules.
- **Playbook steps go to seats on any machine.** A remote hand-off uses the same delivery code as a local one, not `t3_thread_send`. A step whose seat is gone comes back to the Captain with the reason, where it had gone there silently.
- **Expiry is treated like un-pair.** Upstream leaves the host's thread alone in both cases. J5 archives the seats in both, restorably.
- **Stop and archive follow upstream:** owed until they land. That is an exception to D46 for Crew stops and archives only; every other link call is still never replayed.
- **Caps** on the roster card follow the local rules, within the link's level, which stays the host's ceiling.
- **Allow this once extends across machines as one item.** The Captain's ask carries the host's escalation, the Inbox shows the host's record, and the grant reaches the host from the person's client with their own access there. The Captain's server never passes a grant over the link, since then a caller could lift its own limit.
- **Two parts.** Launch with personas, the seat record and rules, messages, stop and archive, restore and settle, the follower and notices, Fleet, un-pair and expiry, allow-once and the docs come first. Playbook hand-offs, `replaces` across machines, remote seats on the roster card and roster changes delivered there follow.

Jackson approved the plan on 2026-11-28 ("Plan LGTM, begin"). Who may grant Allow this once is a separate decision (#1284) and is not part of this one.
