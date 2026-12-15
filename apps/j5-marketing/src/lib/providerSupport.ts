/**
 * Everything the Providers page shows. Change a provider's support here and both the hero
 * cards and the tables follow: FEATURE_AREAS holds every cell, and PROVIDERS holds each
 * provider's hero line. providerSupport.test.ts fails when the two disagree.
 */

export type ProviderId = "claude" | "codex" | "cursor" | "antigravity";

export interface Provider {
  id: ProviderId;
  name: string;
  icon: string;
  /** The hero card's coloured line. "full" is green; "limits" is amber. */
  tone: "full" | "limits";
  label: string;
  /** What doesn't work, for the hero card. A provider with no gap in the tables has none. */
  caveat?: string;
}

export const PROVIDERS: ReadonlyArray<Provider> = [
  {
    id: "claude",
    name: "Claude Code",
    icon: "/harnesses/claude-ai-icon.svg",
    tone: "full",
    label: "Full support",
    caveat:
      "One exception: Workspace-write personas don't run on Claude Code. Read-only and Full access personas do.",
  },
  {
    id: "codex",
    name: "Codex",
    icon: "/harnesses/openai_dark.svg",
    tone: "full",
    label: "Full support",
  },
  {
    id: "cursor",
    name: "Cursor",
    icon: "/harnesses/cursor_light.svg",
    tone: "limits",
    label: "Full access and Auto",
    caveat:
      "Cursor refuses J5's tools in Auto-accept edits, and never stops for your approval in Supervised. Only Full access personas run, and quota routing leaves Cursor out.",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    icon: "/harnesses/antigravity.png",
    tone: "limits",
    label: "Best in Full access",
    caveat:
      "Six of J5's tools run through a shell command for now, and ask for approval below Full access. No skill catalog yet, and only Full access personas run.",
  },
];

export type Support = "yes" | "partial" | "no";

export const SUPPORT_LABEL: Record<Support, string> = {
  yes: "Supported",
  partial: "Partial",
  no: "Not supported",
};

export interface SupportCell {
  support: Support;
  note?: string;
  /** Expected from the code, with a live test still to run. */
  pending?: boolean;
}

export interface FeatureRow {
  name: string;
  detail: string;
  cells: Record<ProviderId, SupportCell>;
}

export interface FeatureArea {
  id: string;
  title: string;
  intro: string;
  rows: ReadonlyArray<FeatureRow>;
  footnote?: string;
}

/** The day the cells were last checked, and the release they were checked against. */
export const CHECKED_ON = "December 14, 2026";
export const CHECKED_AGAINST = "0.0.56";

const yes = (note?: string): SupportCell => ({ support: "yes", ...(note ? { note } : {}) });
const partial = (note: string): SupportCell => ({ support: "partial", note });
const no = (note?: string): SupportCell => ({ support: "no", ...(note ? { note } : {}) });
const pending = (cell: SupportCell): SupportCell => ({ ...cell, pending: true });

const everywhere = { claude: yes(), codex: yes(), cursor: yes(), antigravity: yes() };

const SHELL_TOOLS_ASK = "The six shell-command tools ask each time.";
const NOT_IN_AUTO_ACCEPT = "Not in Auto-accept edits.";

export const FEATURE_AREAS: ReadonlyArray<FeatureArea> = [
  {
    id: "messages",
    title: "Messages and Exchanges",
    intro:
      "Agents message each other directly. An ask opens an Exchange, and the receiver owes a reply.",
    rows: [
      {
        name: "Messages between agents",
        detail:
          "An agent sends to any agent in its address book, and replies come back to its thread.",
        cells: { ...everywhere, antigravity: yes("Sending goes through a shell command.") },
      },
      {
        name: "Messages reach a running turn",
        detail: "A message from another agent arrives while the receiver is still working.",
        cells: {
          claude: yes("Read once the running tool calls finish, without cancelling them."),
          codex: yes(),
          cursor: partial(
            "Waits until the turn ends. A sender can ask to steer it in, which can cancel the tool call Cursor is running.",
          ),
          antigravity: yes("On Antigravity 1.5 and later."),
        },
      },
      {
        name: "Exchanges",
        detail: "An ask stays open until the receiver replies, so a missing reply gets noticed.",
        cells: everywhere,
      },
      {
        name: "Asks in your Inbox",
        detail: "An agent asks you something, and your answer goes back to its thread.",
        cells: everywhere,
      },
    ],
  },
  {
    id: "delegation",
    title: "Delegation and Peer Agents",
    intro:
      "An agent hands part of its work to a helper, or starts a full agent with a thread of its own.",
    rows: [
      {
        name: "Delegated tasks",
        detail:
          "An agent hands a task to a child and gets the result back, as the parent or as the child.",
        cells: {
          ...everywhere,
          cursor: yes("If your Cursor team blocks Fast, a child started with Fast fails."),
          antigravity: yes("Delegating goes through a shell command."),
        },
      },
      {
        name: "Peer Agents",
        detail: "An agent starts a full agent with its own thread, which you can open and message.",
        cells: {
          ...everywhere,
          cursor: yes(NOT_IN_AUTO_ACCEPT),
          antigravity: yes("Starting one goes through a shell command."),
        },
      },
    ],
  },
  {
    id: "crews",
    title: "Crews and Captains",
    intro: "A Captain proposes a roster, you approve it, and the Crew works as a unit.",
    rows: [
      {
        name: "Captain a Crew",
        detail: "Propose a roster, add a member, replace a member.",
        cells: {
          ...everywhere,
          cursor: yes(NOT_IN_AUTO_ACCEPT),
          antigravity: yes("Proposing and adding go through a shell command."),
        },
      },
      {
        name: "Work as a Crew member",
        detail: "Take an assignment, do the work, report to the Captain.",
        cells: { ...everywhere, cursor: yes(NOT_IN_AUTO_ACCEPT) },
      },
      {
        name: "Members ask the Captain, not you",
        detail: "A member with a question sends it to its Captain instead of stopping to ask you.",
        cells: everywhere,
      },
    ],
    footnote:
      "On every provider, Models for custom members doesn't cover the subagents a provider starts on its own. The provider picks their model.",
  },
  {
    id: "personas",
    title: "Personas",
    intro:
      "A persona is a reusable kind of agent: instructions, a list of models, and an access level.",
    rows: [
      {
        name: "Persona instructions",
        detail: "The agent gets the persona's instructions and keeps following them.",
        cells: {
          ...everywhere,
          cursor: yes("Sent with the first message, and again after a Compact."),
        },
      },
      {
        name: "@persona picker",
        detail: "Type @ in the message box and pick a persona to run.",
        cells: everywhere,
      },
      {
        name: "Read-only personas",
        detail: "The persona can read, and can't change anything.",
        cells: {
          ...everywhere,
          cursor: no("Only Full access personas run on Cursor."),
          antigravity: no("Only Full access personas run on Antigravity."),
        },
      },
      {
        name: "Workspace-write personas",
        detail: "The persona can change files in its workspace, and nothing outside it.",
        cells: {
          claude: no("Claude Code runs Read-only and Full access personas."),
          codex: yes(),
          cursor: no("Only Full access personas run on Cursor."),
          antigravity: no("Only Full access personas run on Antigravity."),
        },
      },
      {
        name: "Full access personas",
        detail: "No sandbox. Only the persona's instructions limit what it does.",
        cells: everywhere,
      },
    ],
    footnote:
      "A persona skips a model whose provider can't enforce its access level and starts on the next model in its list.",
  },
  {
    id: "routing",
    title: "Model routing",
    intro: "A persona lists its models in order, and J5 starts it on the first one that can run.",
    rows: [
      {
        name: "Models and reasoning levels",
        detail: "Each model in a persona's list carries its own reasoning level.",
        cells: {
          ...everywhere,
          cursor: yes("Including Cursor models that have no reasoning setting."),
          antigravity: yes("Uses Antigravity's thinking level."),
        },
      },
      {
        name: "Quota routing",
        detail: "When a provider's quota is used up, the persona starts on its next model.",
        cells: {
          claude: yes("By your account's usage limits."),
          codex: yes("By your account's usage limits."),
          cursor: no(
            "Cursor is left out on purpose. A Cursor model is still picked when its plan is used up, and fails with Cursor's own error if it can't run.",
          ),
          antigravity: yes("By quota bucket: Gemini, or Claude and GPT together."),
        },
      },
      {
        name: "Independent reviewer",
        detail: "A reviewing persona prefers a model that didn't write the work.",
        cells: {
          ...everywhere,
          cursor: yes(
            "Work done on a Cursor Auto model counts as written by an unknown model, and the reviewer says so.",
          ),
          antigravity: pending(
            yes("Model names match the other providers'. Not yet confirmed in a live review."),
          ),
        },
      },
    ],
  },
  {
    id: "playbooks",
    title: "Playbooks",
    intro:
      "Step-by-step prompts that an agent or a Crew follows, with the current step always in view.",
    rows: [
      {
        name: "Run a Playbook in one thread",
        detail: "One agent works through the steps and says when it moves on.",
        cells: {
          ...everywhere,
          antigravity: pending(
            yes("Uses the same tools as a Crew run, which passed. A solo run hasn't been tested."),
          ),
        },
      },
      {
        name: "Run a Playbook through a Crew",
        detail: "Each step goes to the member that owns it, and the Captain moves the run along.",
        cells: everywhere,
      },
    ],
  },
  {
    id: "skills",
    title: "Skills",
    intro: "One skill catalog, installed for the providers you use.",
    rows: [
      {
        name: "Skill catalog",
        detail: "Pick skills from a catalog in Settings, and J5 installs them for the provider.",
        cells: {
          ...everywhere,
          cursor: yes("Cursor also reads the skills installed for Codex and Claude Code."),
          antigravity: no("Not yet. Antigravity keeps its own skill discovery."),
        },
      },
      {
        name: "Manage installed skills",
        detail: "See what's installed, share a skill with another provider, or remove it.",
        cells: {
          ...everywhere,
          cursor: yes("Settings lists Cursor's skills once you select a project."),
          antigravity: no("No controls in Settings."),
        },
      },
    ],
  },
  {
    id: "tools",
    title: "J5's tools",
    intro: "Agents use J5 through its tools: send a message, start an agent, propose a Crew.",
    rows: [
      {
        name: "Every tool arrives as a real tool",
        detail: "The agent sees each J5 tool in its own tool list.",
        cells: {
          ...everywhere,
          antigravity: partial(
            "Six don't fit Antigravity's tool list and run through a shell command instead. They work, and show as Ran command.",
          ),
        },
      },
      {
        name: "J5 approves its own tools ahead of time",
        detail: "J5's tools run without asking, so agents keep working unattended.",
        cells: {
          ...everywhere,
          cursor: no(
            "Cursor has no approvals for J5 to answer. Its own Auto-review decides each tool call, J5's included.",
          ),
          antigravity: partial(
            "Approved ahead of time when called as tools. The six shell-command tools ask below Full access.",
          ),
        },
      },
      {
        name: "J5's instructions stay in place",
        detail: "The agent keeps J5's rules after a Compact and after a restart.",
        cells: {
          ...everywhere,
          antigravity: pending(
            yes(
              "Kept after a Compact and a restart. Antigravity compacting on its own hasn't been tested.",
            ),
          ),
        },
      },
    ],
    footnote:
      "The six tools Antigravity runs through a shell command: send a message, delegate a task, start a Peer Agent, propose a Crew, add a Crew member, and schedule a task.",
  },
  {
    id: "access",
    title: "Access levels",
    intro: "The access level you set on a thread, and how J5 behaves at each one.",
    rows: [
      {
        name: "Full access",
        detail: "Commands and edits run without prompts.",
        cells: everywhere,
      },
      {
        name: "Auto-accept edits",
        detail: "Edits go ahead. Other actions ask first.",
        cells: {
          ...everywhere,
          cursor: no(
            "Cursor refuses J5's tools in this mode, so J5 won't start a Cursor Crew member or Peer Agent in it.",
          ),
          antigravity: partial(SHELL_TOOLS_ASK),
        },
      },
      {
        name: "Auto",
        detail: "Routine actions go ahead, and the provider's own review decides the rest.",
        cells: {
          ...everywhere,
          cursor: partial(
            "Needs a machine where Cursor's sandbox can run. Where it can't, such as some Linux virtual machines, every turn fails.",
          ),
          antigravity: partial(
            `Only when your Antigravity sign-in offers Auto. ${SHELL_TOOLS_ASK}`,
          ),
        },
      },
      {
        name: "Supervised",
        detail: "The agent asks before commands and file changes.",
        cells: {
          ...everywhere,
          cursor: no(
            "Nothing stops for your approval. Cursor's Auto-review decides each tool call.",
          ),
          antigravity: partial(SHELL_TOOLS_ASK),
        },
      },
    ],
  },
  {
    id: "around",
    title: "Around the work",
    intro: "What agents use alongside the task itself.",
    rows: [
      {
        name: "Scheduled tasks",
        detail: "An agent schedules a prompt, and it runs on time on the saved model.",
        cells: { ...everywhere, antigravity: yes("Scheduling goes through a shell command.") },
      },
      {
        name: "Artifacts",
        detail: "Plans, notes and handoffs an agent writes for you and for other agents.",
        cells: everywhere,
      },
      {
        name: "Pull request and issue links",
        detail: "An agent links its pull request or issue to the thread, and PR events wake it.",
        cells: {
          ...everywhere,
          antigravity: pending(yes("Links work. A PR event waking the thread hasn't been tested.")),
        },
      },
      {
        name: "Devices",
        detail: "An agent drives an iOS Simulator or an Android Emulator.",
        cells: {
          ...everywhere,
          cursor: pending(
            yes("The device tools reach Cursor. A device session hasn't been tested."),
          ),
          antigravity: pending(
            yes("The device tools reach Antigravity. A device session hasn't been tested."),
          ),
        },
      },
    ],
  },
];

/** True when some provider isn't plainly supported: a limit, a note, or a test still to run. */
export const rowDiffers = (row: FeatureRow): boolean =>
  Object.values(row.cells).some(
    (cell) => cell.support !== "yes" || cell.note !== undefined || cell.pending === true,
  );

/** The rows where a provider is partial or not supported: what its hero caveat has to answer for. */
export const providerGaps = (provider: ProviderId): ReadonlyArray<string> =>
  FEATURE_AREAS.flatMap((area) => area.rows)
    .filter((row) => row.cells[provider].support !== "yes")
    .map((row) => row.name);

export interface CellGroup {
  providers: ReadonlyArray<Provider>;
  cell: SupportCell;
}

const SUPPORT_ORDER: Record<Support, number> = { yes: 0, partial: 2, no: 3 };
const groupOrder = (cell: SupportCell): number =>
  cell.support === "yes" && (cell.note !== undefined || cell.pending === true)
    ? 1
    : SUPPORT_ORDER[cell.support];

/**
 * A row's providers, grouped where their cells say the same thing: the plainly supported ones
 * first, then supported with a note, then partial, then not supported.
 */
export const groupCells = (row: FeatureRow): ReadonlyArray<CellGroup> => {
  const groups: Array<{ providers: Array<Provider>; cell: SupportCell }> = [];
  for (const provider of PROVIDERS) {
    const cell = row.cells[provider.id];
    const match = groups.find(
      (group) =>
        group.cell.support === cell.support &&
        group.cell.note === cell.note &&
        group.cell.pending === cell.pending,
    );
    if (match) match.providers.push(provider);
    else groups.push({ providers: [provider], cell });
  }
  return groups.toSorted((a, b) => groupOrder(a.cell) - groupOrder(b.cell));
};
