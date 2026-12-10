---
title: "Memory Vaults"
kind: definition
---

# Memory Vaults

## Problem

Durable agents lose long-lived synthesis across compactions, context handoffs, fresh threads, and respawns: decisions, project context, daily focus, and reusable knowledge either vanish from the context window or get re-discovered from scratch across Jira, GitHub, Confluence, and earlier conversations ([problems](../problems.md): context as bad memory, human attention). Project artifacts hold turn deliverables and versioned handoffs for one project, and [Memos](memos.md) hold small per-agent deferrals; neither gives a person a long-lived, user-owned operating memory that spans projects, Crews, and days, with explicit human control over which agents may read or update it.

## Definition

A **Memory Vault** is a user-owned, long-lived Markdown and Git directory on one server that the platform registers, validates, searches, and selectively exposes to agents through platform tools. A server can hold zero, one, or many Memory Vaults — for example, one for work operating memory, one for a specific domain, and one for personal notes — and each vault remains plain files on disk that the person can read, edit, and version outside J5 Code (for example in Obsidian, an editor, or Git).

**Mechanical vs. judgment.** The platform owns the mechanics: registering vaults, resolving scoped activation and parent-to-child inheritance, enforcing access and path boundaries, running ranked frontmatter-aware search and structural checks, delivering vault awareness into agent turns, and showing factual health and Git status. Each vault's `AGENTS.md`, templates, workflows, and the agents working with it own the judgment: what is worth recording, when to promote reusable knowledge, and verifying mutable claims against authoritative systems rather than treating cached notes as live truth. The platform never silently summarizes turns into a vault and never auto-commits or pushes Git changes.

**Authority never replicates.** Every Memory Vault lives on one server and is owned by its filesystem and Git repository ([cross-device](../cross-device.md)). J5 Code does not replicate or merge vault files across machines; cross-machine sync stays in the person's own Git remote. Multi-environment clients scope vault controls to each thread's server, label vaults by server when more than one server is connected, render unreachable servers as unknown with a staleness clock, and report older servers that lack vault support as unsupported rather than empty.

**Visible folders and safe roots.** Newly created vaults live in a visible user folder chosen at creation (suggested under `~/J5 Vaults/<slug>`), never hidden inside J5 Code's internal app data directory. Attached folders are canonicalized before registration, and the server refuses overlapping vault registrations or any root inside or enclosing protected system or application directories (such as the server's configured state directory, `~/.j5code`, `~/.ssh`, or `/`).

**Presets in server state, not agent-editable config.** Each registered vault carries an Owner-controlled **preset**:

- **PARA** (default for newly created structured vaults): applies opinionated PARA operating-memory mechanics derived from `fh-memory` — intent-aware ranked search (`recall`, `find`, `resume`, `relationship`, `current`) that boosts canonical project/area/daily pages and exact identifiers while downranking raw captures and skipping templates/state, structural validation (required PARA directories, `README.md` control pages, frontmatter fields keyed by note `type`, naming conventions, link resolution, and Git hygiene including tracked `README.md` exemptions), and overwrite protection for raw captures (`03_Resources/Source Material/`).
- **Generic** (default for blank vaults and plain Markdown/Obsidian folders): applies universal field-weighted and exact-identifier ranked search alongside universal health checks (broken `[[WikiLink]]` and relative links, malformed YAML frontmatter, and tracked secret-shaped filenames).

Both presets report note verification dates (`last_verified`) separately from filesystem modification times (`modified`), and refuse overwriting any existing note whose frontmatter marks `immutable: true`. Because the preset lives in server state and only an Owner changes it, an agent cannot weaken its own vault rules.

**Three scopes and recursive parent inheritance.** Activation binds each vault to a scope with an explicit mode — `off`, `read`, or `read_write` — or leaves it unset to inherit. The three scopes match [People and access](people-and-access.md): **Server**, **Project**, and **Thread**.

- A **root thread** (with no parent in the agent tree) resolves `thread` > `project` > `server` > `off`.
- A **child thread** — a Peer Agent, a Crew seat, a `delegate_task` delegate, or a side chat — resolves `thread` > **its parent's effective access (recursive)**, sharing the ancestry walk of [People and access](people-and-access.md). An ordinary thread fork is a sibling and does not inherit from its source thread.
- Resolution is live on every read and tool call, fails closed (`off`) on a cyclic or truncated walk, and stops at the machine boundary (a child running on another server never inherits a vault from its parent's server).
- A thread whose effective runtime sandbox is `readOnly` (such as a read-only Persona, a read-only custom Crew seat, or a thread in plan mode) is clamped to at most `read` on every vault; ordinary interactive threads that prompt for approval are not clamped.
- Provider-native Subagents share their parent session's MCP credentials and therefore follow their parent's exact effective vault access; the interface shows their thread binding as read-only rather than offering an override that cannot take effect.

**People and access.** For now, creating, attaching, detaching, changing a vault's preset, managing setup, and toggling vault bindings at **Server**, **Project**, or **Thread** scope are **Owner-only**. Before an Owner enables a vault on a Project or Thread that other people reach — including through live descendants in another project — the interface names everyone who reaches it and notes that future children inherit access and that turning a vault off stops future tool calls without recalling text already shared in conversation history. Collaborators see read-only summaries of vaults actively enabled on threads they reach (never unbound `off` vaults, host paths, or unreachable ancestors) and their agents use enabled vaults normally. Viewers see no Memory Vault controls, vault metadata, or vault RPCs ([People and access](people-and-access.md) AC24).

**Five platform tools and honest guardrails.** Agents reach active vaults through five `t3-code` MCP tools scoped to the calling thread's machine (hidden from outside MCP clients, for now): `j5_vault_list` (active vaults, or files within one vault), `j5_vault_search` (ranked search across one or all active vaults), `j5_vault_read` (bounded UTF-8 read with content digest), `j5_vault_write` (`write`, `move`, or `delete` with compare-and-swap digest checks), and `j5_vault_validate` (on-demand health checks). Every file operation shares the same path-jail, symlink, and secret-path guardrails. Compare-and-swap digests and per-vault write serialization prevent concurrent agents on the same server from silently clobbering one another, while remaining honest that external edits from Obsidian or Git are outside the server's lock. On local non-sandboxed `read_write` sessions, `j5_vault_list` also returns the vault's `rootPath` so an agent asked by the user can run Git commands or vault scripts; read-only and sandboxed sessions receive vault-relative paths only. MCP path jailing and `read` clamping are tool guardrails and sandbox bridges, never OS containment against a full-access shell agent.

**Pre-approval follows divergence D3.** Read-only vault tools are pre-approved on Codex and Claude (including Claude's read-only sandbox). `j5_vault_write` is pre-approved on Codex only under non-interactive approval policies whose sandbox is not `readOnly` (covering full-access threads and saved `workspaceWrite` personas while still prompting on interactive Codex threads), and is excluded from Claude's read-only sandbox allowlist. Non-read-only Claude sessions follow upstream's `mcp__t3-code__*` allowance, where the Owner's explicit `read_write` binding is the human gate.

**Cache-preserving, compaction-aware context delivery.** Static standing instructions stay minimal (one short sentence naming the five vault tools so deferring harnesses discover them). Active vault names, descriptions, and access modes are delivered dynamically through J5's unified turn preamble (extending [divergence D43](../upstream.md) alongside Crew context) rather than by mutating system prompts mid-session:

- Threads with no active vaults and no prior vault delivery take upstream's fast path with zero injected tokens.
- On the first turn with active vaults, and whenever bindings change mid-thread — including when the last active vault is turned off — the next turn or steer prepends a compact `<j5_memory_vault_context>` update without busting the cached prompt prefix, recording it as a collapsed notice once the provider accepts the send.
- Delivery state is tracked per `(thread, provider conversation)` together with the thread's compaction/handoff boundary (`contextBoundaryOrdinal` and completed `compaction` items), so a scheduled fresh run never erases the main conversation's receipt, and the first turn after any compaction or context handoff automatically re-injects the active vault list without restarting the provider process.
- Vault disk or missing-path errors emit a degraded warning notice rather than aborting a turn.

**Opt-in Labs feature.** Memory Vaults is off by default on every server (`memoryVaultsEnabled: false`) and enabled per server by an Owner in **Settings → Labs**. While off, the Memory Vaults header trigger, **Settings → Memory Vaults** nav entry, command palette action, `j5_vault_*` MCP tools, and turn preambles stay hidden and refused server-side; saved vault records and files on disk remain untouched so toggling it back on restores them cleanly, and any thread that previously received an active vault preamble gets a single revocation notice on its next turn.

**Agent-guided setup interview.** Creating a new vault offers three doors: a **Structured PARA Vault** (default — a generalized, vendor-neutral starter derived from `fh-memory`, preserving its MIT/Claudesidian attribution and a J5-adapted `BOOTSTRAP.md`), a **Blank Vault** (minimal `AGENTS.md` and `BOOTSTRAP.md`), or **Import Existing Folder** (either **as-is**, skipping the interview unless requested, or **convert to PARA**, non-destructively adding missing PARA folders and starter files without overwriting existing files). For a new vault or PARA conversion, the server initializes the folder (fresh `git init` for new vaults), binds `read_write` on a new Setup Thread atomically before Turn 1 while leaving Server and Project `off`, and immediately starts Turn 1 on the vault's server (in a normal scratch folder, falling back cleanly to a chosen project if scratch is unavailable — never binding the vault root as a thread worktree) so the agent reads `BOOTSTRAP.md` and interviews the user one question per turn in plain chat. Setup threads are ordinary durable threads in the sidebar with no separate setup-tracking state machine; Owners can launch a fresh setup interview anytime from **Settings → Memory Vaults**.

**Surfaces and reverse states.** When enabled in **Settings → Labs**, a **Memory Vaults** book-marked control sits in the chat header immediately to the left of **Toggle thread details** (rendered once in both normal and inline-right-panel headers, moving with the details toggle animation, hidden for Viewers). Its popover stays slim: per-thread vault controls (Owner) or active-vault summary (Collaborator), effective provenance, uncommitted Git change count, and `"Checked <time>"` doctor status with an on-demand **Run doctor** action. Draft threads show inherited Project and Server defaults read-only until the first send. **Settings → Memory Vaults** (Owner-only, scoped by environment) owns creating, importing, detaching, changing presets, starting setup interviews, and setting Server and Project defaults. Desktop offers **Open folder** only when the vault lives on that desktop's machine; remote vaults show a server-labeled path to Owners. Mobile ships a read and Owner-toggle sheet in the thread view and a per-machine switch in **Settings → Labs**. Every activation can be set to `off` or reset to `inherit`, and **Detach** removes only J5's registry record while leaving every file untouched on disk.

### What it is not

- **Not an automatic turn summarizer or hidden database.** Agents write durable Markdown deliberately under the vault's contract; J5 never silently ingests conversation transcripts.
- **Not a cross-machine sync engine.** Each vault belongs to one server; Git handles backup and multi-machine sync, and J5 never auto-commits or auto-pushes.
- **Not OS containment.** A full-access shell agent can reach the local machine directly; MCP path jailing and `read` clamping guard accidental writes and bridge restricted sandboxes.
- **Not a Playbook or custom config DSL.** Setup runs as a plain thread following `BOOTSTRAP.md` (preserving [Playbooks](playbooks.md) AC1), and v1 uses server-stored presets (`para` / `generic`) rather than an agent-writable config file inside the vault.

### Later

Set aside on purpose for later releases; an item leaves this list when the definition takes it in.

- **In-app Vault Browser** — browsing, searching, and reading vault notes and diffs inside the right panel or a dedicated page, matching Artifacts.
- **Collaborator-managed vault bindings** — letting Collaborators toggle bindings for team-scoped vaults once vault visibility scopes exist beyond Owner-owned server vaults.
- **Deleting a vault from disk** — destructive removal of managed vault directories (Detach only for now).
- **Draft-thread override buffering** — overriding a thread's vault bindings before its first message is sent.
- **Hardened Git template URL cloning** — cloning a user-supplied template repository directly from `+ New Memory Vault`.
- **Bundled companion skills** — optional installable `daily-brief`, `memory-search`, and `memory-update` skills in J5's skill catalog, once namespace collision with user-installed skills is handled.
- **Custom vault profile manifests** — declarative per-vault search/validation profiles beyond the `para` and `generic` presets.
- **Cross-machine vault forwarding** — accessing a linked server's vaults from an agent on another machine.

## Acceptance criteria

### Vaults and presets

1. A server supports zero, one, or many registered Memory Vaults, each backed by a plain Markdown and Git directory on that server; vault files never replicate between servers.
2. Newly created vaults default to a visible user directory chosen at creation (never inside J5 Code's internal app data directory); attached roots are canonicalized, and registering overlapping vaults or any root inside or enclosing protected directories (the server's state directory, `~/.j5code`, `~/.ssh`, `/`) is refused.
3. Each vault carries an Owner-controlled preset (`para` or `generic`) stored in server state that agents cannot modify.
4. Detaching a vault removes its J5 registry record and bindings while leaving every file and Git history on disk untouched; attaching that folder again restores it.
5. J5 Code never auto-commits or auto-pushes a vault's Git repository; the Brain popover reports the count of uncommitted changes measured from `git status`, or unknown when Git status cannot be read.

### Scopes, access and inheritance

6. Vault bindings exist at three scopes — Server, Project, and Thread — each with explicit mode `off`, `read`, or `read_write`, or unset to inherit; default when unbound everywhere is `off` (fail-closed).
7. A root thread resolves `thread` > `project` > `server` > `off`; a child thread (Peer Agent, Crew seat, `delegate_task` delegate, or side chat) resolves `thread` > its parent's effective access recursively, using the shared ancestry helper of [People and access](people-and-access.md) (excluding ordinary thread forks).
8. Inheritance resolution runs live on every read and tool call, fails closed (`off`) on any cyclic or truncated ancestry walk, and stops at the machine boundary.
9. Every resolved vault carries its exact provenance (for example, `Inherited from Server`, `Inherited from Project`, `Inherited from parent agent <name>`, `Overridden on this thread`, or `Clamped to read-only`).
10. A thread whose effective platform runtime policy has a `readOnly` sandbox (or plan mode) is clamped to at most `read` on every vault; ordinary interactive threads that prompt for approval are not clamped.
11. Observed provider-native Subagents follow their parent session's effective vault access; their Brain popover displays `This thread` as read-only rather than offering an override that cannot take effect.
12. For now, creating, attaching, detaching, changing a vault's preset, managing setup, and changing bindings at Server, Project, or Thread scope are Owner-only; before an Owner enables a vault on a scope other people reach (including through live descendants in another project), the interface names those people and notes that future children inherit access and that revoking a vault stops future tool calls without recalling already-shared chat text.
13. Collaborators see read-only summaries of vaults actively enabled (`read` or `read_write`) on threads they reach and never see unbound (`off`) vaults, host `root_path`, or unreachable ancestors; their agents use enabled vaults normally.
14. Viewers see no Brain control, no Memory Vault settings, and no vault RPC responses ([People and access](people-and-access.md) AC24).

### Agent tools and validation

15. Agents interact with active vaults on their thread's server through five `t3-code` MCP tools hidden from outside MCP clients: `j5_vault_list`, `j5_vault_search`, `j5_vault_read`, `j5_vault_write`, and `j5_vault_validate`; every handler enforces `min(liveBinding, effectiveSandboxPolicy)` on every call.
16. Every file operation (`list`, `search`, `read`, `write` including both ends of `move`, and `validate`) enforces the shared path jail, symlink containment, regular-file checks, and case-insensitive `.git/` and secret-path guards (validation may flag a forbidden filename without reading its contents).
17. `j5_vault_list` omits `rootPath` for read-only, sandboxed, and remote/non-local sessions, and returns `rootPath` only on local non-sandboxed `read_write` sessions; passing `vaultId` lists files within that vault.
18. `j5_vault_search` searches across all active vaults when `vaultId` is omitted, applies preset-appropriate ranking (`para` intent modes and downranking, or `generic` field-weighted and exact-identifier ranking), returns `vaultId`, `relativePath`, `digest`, `last_verified` separately from `modified`, and bounded snippets under the output cap, and reports an explicit warning if large-vault caps truncate traversal.
19. `j5_vault_read` returns bounded UTF-8 content with truncation metadata and a SHA-256 `digest`, and refuses binary files cleanly.
20. `j5_vault_write` supports `op: "write" | "move" | "delete"`, requires `vaultId` and `expectedDigest` (`null` for create-only), serializes writes per vault on the server, refuses occupied move destinations, refuses deleting directories, and refuses overwriting or deleting notes marked `immutable: true` in frontmatter (and `03_Resources/Source Material/` under the `para` preset).
21. `j5_vault_validate` runs on-demand structural and hygiene checks matching the vault's preset (`para` or `generic`), returns structured errors and warnings, and records `"Last checked <time>"` so cached UI status wears a staleness clock rather than looking falsely green after external edits.
22. Read-only vault tools are annotated read-only, non-destructive, and closed-world and are pre-approved in Claude's read-only sandbox; `j5_vault_write` is excluded from Claude's read-only allowlist and interactive coordination pre-approvals, and is pre-approved on Codex only under non-interactive approval policies whose sandbox is not `readOnly`.

### Context delivery and compaction

23. Standing static instructions add at most one concise sentence (≤300 bytes) naming the five vault tools so deferring harnesses discover them.
24. A thread with zero active vaults and no prior non-empty vault delivery on that provider conversation skips vault preamble injection completely.
25. On the first turn with active vaults, and on any turn or steer after active vaults change — including revoking the last active vault — the unified turn preamble prepends a compact `<j5_memory_vault_context>` update (naming active vaults, descriptions, modes, and tools, never `rootPath` or unbound vaults) without mutating system prompts, and records a collapsed platform notice only after the provider accepts the send.
26. Delivery state is tracked per `(thread, provider conversation)` together with the thread's compaction and fresh-context boundary (`contextBoundaryOrdinal` and completed `compaction` items); a scheduled fresh run never erases the main conversation's receipt, and the first turn after any compaction or context handoff automatically re-injects active vaults with a boundary-scoped notice ID that does not deduplicate against earlier turns.
27. A missing vault directory or unreadable vault emits a degraded warning notice rather than failing turn start, and both web and mobile render `<j5_memory_vault_context>` as a collapsed platform notice rather than raw markup.

### Setup interview

28. Creating or importing a vault offers three doors: **Structured PARA Vault** (default, generalized vendor-neutral starter with MIT/Claudesidian attribution and a J5-adapted `BOOTSTRAP.md`), **Blank Vault**, and **Import Existing Folder** — either **as-is** (skips the interview unless requested) or **convert to PARA (`fh-memory` structure)** (non-destructively adds missing PARA folders and starter guides without overwriting existing files, then starts an agent-led migration interview).
29. Creating a new vault (or importing with **Import and convert to PARA**) starts a real Setup Thread on the vault's server (in a normal scratch folder, falling back cleanly to a chosen project if scratch is unavailable, never binding the vault root as a thread worktree) with a thread-level `read_write` binding installed atomically before Turn 1 while Server and Project bindings remain `off`, immediately starting Turn 1 so the agent reads `BOOTSTRAP.md` and begins the interview.
30. Setup threads are ordinary durable threads in the sidebar with no separate setup-tracking state machine; Owners can start a fresh setup interview for any vault anytime from **Settings → Memory Vaults**.

### Surfaces and reverse states

31. A **Memory Vaults** book-marked trigger sits in the chat header immediately to the left of **Toggle thread details** (rendered once in both standard and inline-right-panel layouts, sliding smoothly with the details toggle, clearing the header breadcrumb, People chip, and Electron drag region, with no continuous GPU-pegging animations); Inbox panels without thread-details controls do not render it.
32. The Memory Vaults trigger shows muted when zero vaults are active, active (with a count badge when more than one is active), and an attention dot when a vault path is missing, validation has errors, or the server is unreachable.
33. The Memory Vaults popover shows per-thread controls (Owner) or read-only active summaries (Collaborator), provenance, uncommitted Git change count, and `"Checked <time>"` validation status with **Run doctor**; draft threads show inherited Project and Server defaults read-only until first send.
34. **Settings → Memory Vaults** (Owner-only, environment-scoped) manages creating, attaching, detaching, presets, Server and Project defaults, and remote server-labeled paths; Desktop offers **Open folder** only for vaults on that desktop's machine, and Mobile offers a thread-level Memory Vaults sheet for viewing and (for Owners) toggling bindings.
35. Multi-environment clients scope the Memory Vaults popover to the active thread's server, label the server when more than one is connected, display unreachable servers as unknown with a staleness clock, and report older servers lacking vault support as unsupported rather than empty.
36. Memory Vaults is off by default (`memoryVaultsEnabled: false` in server settings) and enabled per server by an Owner in **Settings → Labs** (web, desktop, and mobile); while off, the Memory Vaults header trigger, **Settings → Memory Vaults** nav entry, command palette item, `j5_vault_*` MCP tools, management RPCs, and fresh turn preambles stay hidden/refused, previously active threads emit one revocation notice, and saved vaults on disk and in SQLite remain untouched.

## Scenarios

- **Two vaults on a secondary server, setup, and retrieval.** On a secondary build server, the user creates two Memory Vaults: a Structured PARA Vault named _Engineering Memory_ and a Blank Vault named _Scratch Notes_. Creating _Engineering Memory_ opens a Setup Thread on that secondary server with `read_write` bound only to that thread; the agent interviews the user one question per turn, personalizes `AGENTS.md` and `06_Metadata/Context/`, writes a sourced decision note for **Billing Migration**, finds it again with `j5_vault_search` (showing `last_verified` separately from `modified`), and passes `j5_vault_validate`. The user clicks **Finish** and enables _Engineering Memory_ (`read_write`) on **Billing Migration**. (AC1–AC3, AC18, AC21, AC28–AC30, AC34–AC35)
- **Cross-project child inheritance and read-only clamping.** A foreground Captain in **Billing Migration** inherits _Engineering Memory_ (`read_write`) from the project and spawns a Peer Agent into **Website Redesign** (where the vault is `off`) plus a read-only Reviewer Crew seat. The Peer Agent in **Website Redesign** inherits `read_write` recursively from its parent Captain (provenance: `Inherited from parent agent`), while the read-only Reviewer seat is clamped to `read` and refused by `j5_vault_write`. (AC6–AC10, AC15, AC20, AC22)
- **Mid-session toggle, revocation, and compaction survival.** Halfway through a long **L2 Support Rotation** thread, the user clicks the Brain icon and switches _Engineering Memory_ from `off` to `read_write`. Without restarting the session or busting the prompt cache, the next turn delivers a compact `<j5_memory_vault_context>` update. Hours later, after an auto-compaction, the very next turn automatically re-injects the active vault list so the agent does not lose it. When the user later sets the vault to `off` mid-session, the next tool call is refused immediately and the next turn delivers an explicit revocation notice. (AC8, AC15, AC25–AC27, AC31–AC33)
- **Shared project disclosure and Detach.** The user opens **Settings → Memory Vaults** to enable _Engineering Memory_ on **Website Redesign**, which a Collaborator and a Viewer also reach. Before applying the binding, the interface names both people and warns that future children inherit access and that turning a vault off cannot recall already-shared chat text. The Collaborator's Brain popover shows only _Engineering Memory_ read-only (hiding the user's unbound _Scratch Notes_ vault), while the Viewer sees no Brain icon at all. Later, the user detaches _Scratch Notes_; its J5 record disappears while every file and Git commit stays untouched on disk. (AC4, AC12–AC14, AC34)

## History

- 2026-12-01 — created from the four-round, three-provider technical design council (Claude Opus 5.5, Codex GPT-6.2-Astra, Cursor Gemini 4 Neon) anchored on `j5/main` ([record](../../worklog/2026-12-01-memory-vaults-design.md)).
