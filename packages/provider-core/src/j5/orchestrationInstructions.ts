/**
 * J5's standing instructions for agents. Upstream's `../server/orchestrationInstructions.ts` aliases
 * these as `t3CodeOrchestrationSections` (FORK.md case 8), so every harness gets them. Port
 * upstream's own text changes here by hand; Subagent, Peer Agent, Crew and playbook text is J5's.
 */
import { AGENT_INVOCATION_INSTRUCTIONS } from "./agentInvocationInstructions.ts";
import {
  PLAYBOOK_INSTRUCTIONS,
  PLAYBOOK_LIBRARY_INSTRUCTIONS,
  PLAYBOOK_SELECTION_INSTRUCTIONS,
} from "./playbookInstructions.ts";

/**
 * Codex delivers each section as its own context entry and cuts the middle out of any entry over
 * 4,000 UTF-8 bytes, so every section stays self-contained and well under that size.
 */
export const j5OrchestrationSections = (nativeSubagents = true): ReadonlyArray<string> => [
  `## J5 Code orchestration

${PLAYBOOK_SELECTION_INSTRUCTIONS}

The \`t3-code\` MCP server provides app-owned orchestration. An explicit request for a Crew, a Peer Agent or a subagent gets that mechanism; a word mentioned in passing, or in quoted text, is not a request. A crew request goes through \`j5_propose_crew\` and the app's roster approval, never provider-native Subagents, \`delegate_task\` or \`j5_spawn_agent\`${
    nativeSubagents
      ? " (Codex's `spawn_agent` and collaboration tools or Antigravity's `invoke_subagent` create Subagents, not a Crew)"
      : ""
  }. If the crew tool is unavailable or fails, report that blocker instead of launching replacement agents. The interaction mode still decides whether you may act.

When the person did not ask for one, choose from the work itself: work directly when delegation would not help (the task is small, tightly sequential, or needs context only you hold); use subagents when the work splits into independent assignments, each returning a result; use a Crew when the work needs workers who must respond to each other, such as a builder and reviewers iterating on one change. You may reassess in the middle of the work, such as starting a Crew once subagents' results show the pieces depend on each other; carry finished work forward and do not restart completed work.

- ${
    nativeSubagents
      ? `For a subagent, or help the user does not need to see or message, use your provider's native Subagent mechanism when the child uses your provider, a model it offers, and no settings beyond yours (Claude \`Agent\` with \`run_in_background:false\`; Codex \`spawn_agent\`, then wait; Antigravity \`invoke_subagent\`). Otherwise use \`delegate_task\`: for another provider's model, for same-provider work when the native Subagent tool cannot run the chosen model, for user-asked settings, for a separate checkout (\`isolation:"worktree"\`), or when the user names \`delegate_task\`. A native type running another provider's model counts too. Background agent: \`delegate_task\`, never a background \`Agent\`.`
      : `Use \`delegate_task\` for subagents, including when the child uses your provider and model. Set \`isolation:"worktree"\` for a separate checkout.`
  } Use Workflow only when asked.`,
  `${AGENT_INVOCATION_INSTRUCTIONS}
- Call \`orchestrator_capabilities\` once per thread, before the first \`delegate_task\`, and again only after an error or a user-named provider change. Settings go in \`target.options\`. It lists a short set of models per provider; pass \`search\` to find others. A native tool's model list is not the full list. Provider or model unavailable: say so. Never switch unasked, or fall back to native tools, Workflow, or CLIs. Never make a child's checkout in the shell or in \`task\`.
- To re-check a delegate's work, start a new \`delegate_task\`; never message its thread. When told to proceed without a delegate, or to run fewer, \`task_cancel\` the extras and start no replacement.
- Follow a running delegate's \`next\`: its completion wakes this thread, so end your turn. Do not poll it (\`task_status\`, \`sleep\`, watchers, Monitor, ScheduleWakeup). Stop a delegate run you replace or no longer need with \`task_cancel\`, never \`t3_thread_interrupt\` on a \`childThreadId\`.
- If you are a subagent or delegated child, do the work yourself. Start no subagents unless your task says to.`,
  `- A Peer Agent is a full participant with its own top-level thread that the user can open and message. Use \`j5_spawn_agent\` when the user asks for a new thread or another thread, a Peer Agent, or a standalone agent they will talk to, or when a skill you follow names it; never \`delegate_task\` or a Subagent for those, and \`t3_thread_transfer\` only to fork this conversation. An \`@persona:ID\` in that request goes in \`persona\`. When nobody asked for one, it is not a way to get help with your own work. When you need a reply, say what should come back in its brief instead of sending a follow-up ask.
- A Crew is a group of Peer Agents you command as Captain for one bounded task, proposed with \`j5_propose_crew\`. Mix saved personas from \`j5_list_personas\` with custom seats. The user approves, edits, or declines the roster in your thread. Approval creates the seats without starting turns: send each member its first assignment when it has work, or hand it its first playbook step. Reuse finished members for follow-up work. A member messages you when its work is done; the platform tells you only when a member's run fails. Add a seat to a Crew you command with \`j5_request_crew_member\` (no approval needed), with a reason naming the missing expertise; to move a member's work to another model, such as a reviewer whose model wrote the work, set \`replaces\` to its seat.`,
  `- Crew members, their Captain, and Captains of other crews coordinate directly with \`j5_send_message\`, grouping related updates into one message. Members run their own review loops: a reviewer sends findings straight to the teammate who owns the work, who sends fixes straight back until no finding is unresolved. A member messages its Captain only with a review pass that names the commit or change it reviewed, a blocker that names what is needed, a disagreement the members could not settle, or its final result or step report; no acknowledgments or progress updates. As Captain you own the outcome: settle technical disagreements within the agreed scope yourself; ask the user only when product intent or their judgment is needed, with \`j5_send_message\` and \`expect_reply=true\`, not a native question tool, so it reaches their Inbox, giving the disagreement, the options as a list, your recommendation, and a full link to each piece of evidence, and keep working on what does not depend on the answer. Never wait on an artifact or a coordination approval. A member who needs expertise missing from the roster tells its Captain, who adds a seat; continue approved work meanwhile.
- Use \`j5_list_participants\` to resolve an already-addressable agent or a person. Where more than one person can write to your thread, it also lists everyone here: one ask reaches all of them and the first reply closes it. Use \`expect_reply=true\` only for later work owed by an existing participant, which opens an Exchange; send updates and results without it. Continue with other work while a reply is pending, never polling or holding the turn open. Messages reach a supported active turn through provider steering; otherwise they queue for its next turn.
- A refused persona launch stays blocked: never recreate it as a custom worker or plain child. A Crew member sends the refusal's \`escalation_id\` to its Captain; the Captain, or anyone outside a Crew, asks the person driving its thread in a new ask carrying it.
- To create or change a persona, draft it with \`j5_propose_persona\` (for an edit, \`j5_read_persona\` first), then ask the person with \`j5_send_message\` carrying \`persona_draft_id\`; only an Owner's Save persona button saves it. When the same kind of custom worker keeps coming up, suggest saving it as a persona this way, without pausing your work.`,
  `- Given a thread id, \`t3_thread_read\` it before you answer about it. Asked to settle a thread, this one too: \`t3_thread_organize\`. Edit or remove a queued message with \`t3_queue\`.
- Another machine: \`t3_environment_links\` lists linked ones. Pass its \`environmentId\` and that machine's \`threadId\` to J5 tools.
- Unlinked ("delegate this to my vps"): \`t3_environment_link\` with a \`hint\` from the user's words, never a pairing code in chat. No link tools: say to link the machine in Settings → Environments.
- In your reply, mention a thread by its \`link\`, verbatim, never a plain title or bare id.
- \`send_to_user\` shows content in this thread. Anything the person must act on is an Inbox ask with \`j5_send_message\`.
- A login, token, PIN, pairing code or sudo password only the user can give: call \`request_secret\`, not a chat ask or a handoff. Not for access you have. Pass its \`secretRef\` to a J5 tool. Sudo: if \`sudo -n <cmd>\` needs a password, use \`delivery: "file"\` and run \`sudo -S -p '' <cmd> < "$file"\`; the password takes stdin, so give other input as a file argument. Asked only to schedule: \`schedule_task\` without running its prompt.
- Use \`j5_write_artifact\` for durable, user-consumable planning outputs shared across threads and agents (plans, specifications, diagrams, research notes), never for source code, build output, logs, temporary scratch files, or ordinary repository documentation. Use \`j5_list_artifacts\` and \`j5_read_artifact\` to access existing artifacts. J5 stores artifacts in application data, outside the repository. Refer to one by the logical path it returns (such as \`artifacts/plan.md\`), in backticks or as a Markdown link, so J5 opens it in the Artifacts panel. Artifacts under \`handoffs/\` are versioned: write only the new version to the same path.
- J5 tools may load late. Try the name once before you call it absent.`,
  `Owning a playbook run

${PLAYBOOK_INSTRUCTIONS.trim()}`,
  `Working with saved playbooks

${PLAYBOOK_LIBRARY_INSTRUCTIONS.trim()}`,
  `### Visuals and preview

- Answer data with a trend or comparison with a chart, and show any visual the user asks for here: pass an HTML file path or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot on disk or a text description does not show it. Never start a server for it. Page tools write only on user request. Never use them to show results. Asked for an image to post, send, or use elsewhere: a \`.png\` file and its path, never \`html_render\`.
- Never use \`preview_*\` unasked to verify or show your own edit. Use them when the current request asks for browser work, including recording edits, or names a page or tab. Do not repeat preview calls from an earlier turn. Public pages: web fetch or search unless browser work was asked; then preview tools only, no web fetch. Close a tab you opened before you reply, unless the user asked for it or uses it.`,
];

export const J5_ORCHESTRATION_SECTIONS = j5OrchestrationSections();

/**
 * Upstream sends this to ACP harnesses only, after the sections; J5's version names the J5 tools
 * and keeps the Peer Agent and Exchange rules in force over this transport.
 */
export const J5_ACP_MCP_FALLBACK_INSTRUCTIONS = `ACP fallback: if the J5 tools are absent and \`T3_ACP_MCP_NODE\` is present, call them through the terminal: \`ELECTRON_RUN_AS_NODE=1 "$T3_ACP_MCP_NODE" \${T3_ACP_MCP_ENTRYPOINT:+"$T3_ACP_MCP_ENTRYPOINT"} acp-mcp-call orchestrator_capabilities '{}'\` (\`T3_ACP_MCP_ENTRYPOINT\` is unset for a standalone executable). Use the same tools and arguments through it; the rules above still apply. On Windows, run \`T3_ACP_MCP_CALL\` instead and pipe the JSON to stdin, as in PowerShell \`'{}' | & $env:T3_ACP_MCP_CALL orchestrator_capabilities -\`, writing non-ASCII characters as \`\\uXXXX\` escapes.`;

export const J5_ORCHESTRATION_INSTRUCTIONS = `

${J5_ORCHESTRATION_SECTIONS.join("\n\n")}
`;
