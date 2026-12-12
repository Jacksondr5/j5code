/**
 * What the Providers page shows: each J5 feature, and how far each of the four
 * providers J5 is built and tested on supports it. The page's tables and its
 * per-provider summaries are both drawn from this one list.
 */

/** `short` labels a provider where four of them share a phone's width. */
export const PROVIDERS = [
  { id: "claude", name: "Claude Code", short: "Claude", icon: "/harnesses/claude-ai-icon.svg" },
  { id: "codex", name: "Codex", short: "Codex", icon: "/harnesses/openai_dark.svg" },
  { id: "cursor", name: "Cursor", short: "Cursor", icon: "/harnesses/cursor_light.svg" },
  {
    id: "antigravity",
    name: "Antigravity",
    short: "Antigravity",
    icon: "/harnesses/antigravity.png",
  },
] as const;

export type ProviderId = (typeof PROVIDERS)[number]["id"];

export type Support = "yes" | "partial" | "no";

export const SUPPORT_LABEL: Record<Support, string> = {
  yes: "Supported",
  partial: "Partial",
  no: "Not supported",
};

export interface SupportCell {
  support: Support;
  note?: string;
  /** Landed after the stable release named by NIGHTLY_SINCE. */
  nightly?: boolean;
  /** Expected from the code, with a live test still to run. */
  pending?: boolean;
}

export interface FeatureRow {
  name: string;
  /** The name used in a provider's list of limits, where the table's heading isn't there to explain it. */
  summaryName?: string;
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

/** The day the cells were last checked against the code and the open issues. */
export const CHECKED_ON = "December 12, 2026";

/** Cells marked `nightly` landed after this stable release. */
export const NIGHTLY_SINCE = "0.0.55";

/** True when `version` is a later release than `than`, comparing each part as a number. */
export function isLaterRelease(version: string, than: string): boolean {
  const a = version.split(".").map(Number);
  const b = than.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

const yes = (note?: string): SupportCell => ({ support: "yes", ...(note ? { note } : {}) });
const partial = (note: string): SupportCell => ({ support: "partial", note });
const no = (note?: string): SupportCell => ({ support: "no", ...(note ? { note } : {}) });
const nightly = (cell: SupportCell): SupportCell => ({ ...cell, nightly: true });
const pending = (cell: SupportCell): SupportCell => ({ ...cell, pending: true });

const everywhere = { claude: yes(), codex: yes(), cursor: yes(), antigravity: yes() };

const SHELL_TOOLS_ASK = "The six shell-command tools ask each time.";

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
        cells: { ...everywhere, antigravity: yes("Starting one goes through a shell command.") },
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
          cursor: partial(
            "In Full access. At other access levels, a Cursor team admin has to allow J5's tools first.",
          ),
          antigravity: yes("Proposing and adding go through a shell command."),
        },
      },
      {
        name: "Work as a Crew member",
        detail: "Take an assignment, do the work, report to the Captain.",
        cells: everywhere,
      },
      {
        name: "Members ask the Captain, not you",
        detail: "A member with a question sends it to its Captain instead of stopping to ask you.",
        cells: {
          ...everywhere,
          cursor: pending(
            nightly(yes("The rule now reaches Cursor members. A live re-test is pending.")),
          ),
          antigravity: nightly(yes()),
        },
      },
      {
        name: "Model limits on a provider's own subagents",
        detail: "Models for custom members sets which models an agent's helpers may run on.",
        cells: {
          claude: no("Claude picks the model for its own subagents."),
          codex: no("Codex picks the model for its own subagents."),
          cursor: no("Cursor picks the model for its own subagents."),
          antigravity: no("Antigravity picks the model for its own subagents."),
        },
      },
    ],
  },
  {
    id: "personas",
    title: "Personas",
    intro:
      "A persona is a reusable kind of agent: instructions, an ordered list of models, and an access level.",
    rows: [
      {
        name: "Persona instructions",
        detail: "The agent gets the persona's instructions and keeps following them.",
        cells: {
          ...everywhere,
          cursor: nightly(yes("Sent with the first message, and again after a Compact.")),
          antigravity: nightly(yes()),
        },
      },
      {
        name: "@persona picker",
        detail: "Type @ in the message box and pick a persona to run.",
        cells: { ...everywhere, cursor: nightly(yes()), antigravity: nightly(yes()) },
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
          claude: no("Claude runs Read-only and Full access personas."),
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
          cursor: nightly(yes("Including Cursor models that have no reasoning setting.")),
          antigravity: nightly(yes("Uses Antigravity's thinking level.")),
        },
      },
      {
        name: "Quota routing",
        detail: "When a provider's quota is used up, the persona starts on its next model.",
        cells: {
          claude: yes("By your account's usage limits."),
          codex: yes("By your account's usage limits."),
          cursor: no("Cursor stays out. A Cursor model is still picked when its plan is used up."),
          antigravity: nightly(yes("By quota bucket: Gemini, or Claude and GPT together.")),
        },
      },
      {
        name: "Independent reviewer",
        detail: "A reviewing persona prefers a model that didn't write the work.",
        cells: {
          ...everywhere,
          cursor: partial(
            "Works for named models. Cursor's Auto models and Cursor delegates report no model, so their work always looks independent.",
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
          cursor: no("Cursor keeps its own skill discovery."),
          antigravity: no("Antigravity keeps its own skill discovery."),
        },
      },
      {
        name: "Manage installed skills",
        detail: "See what's installed, share a skill with another provider, or remove it.",
        cells: {
          ...everywhere,
          cursor: no("No controls in Settings."),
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
        name: "J5's tools run without asking",
        detail: "J5 approves its own tools ahead of time, so agents keep working unattended.",
        cells: {
          ...everywhere,
          cursor: no(
            "Cursor shows no approvals. Its own Auto-review decides each tool call, J5's included.",
          ),
          antigravity: nightly(
            partial(
              "Approved ahead of time when called as tools. The six shell-command tools ask below Full access.",
            ),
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
      "The six tools Antigravity runs through a shell command: send a message, delegate a task, start a Peer Agent, propose a Crew, add a Crew member, and schedule a task. The workaround goes away with J5's next update from T3 Code.",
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
        summaryName: "Auto-accept edits access level",
        detail: "Edits go ahead. Other actions ask first.",
        cells: {
          ...everywhere,
          cursor: pending(
            partial(
              "Needs a machine where Cursor's sandbox can run. Whether J5's tools run here is still being tested.",
            ),
          ),
          antigravity: partial(SHELL_TOOLS_ASK),
        },
      },
      {
        name: "Auto",
        summaryName: "Auto access level",
        detail: "Routine actions go ahead, and the provider's own review decides the rest.",
        cells: {
          ...everywhere,
          cursor: pending(
            partial(
              "Cursor's Auto-review decides each tool call, and nothing asks you. Same sandbox need and pending test as Auto-accept edits.",
            ),
          ),
          antigravity: partial(
            `Only when your Antigravity sign-in offers Auto. ${SHELL_TOOLS_ASK}`,
          ),
        },
      },
      {
        name: "Supervised",
        summaryName: "Supervised access level",
        detail: "The agent asks before commands and file changes.",
        cells: {
          ...everywhere,
          cursor: no(
            "Cursor's Auto-review decides each tool call, so no approval ever reaches you.",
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
          cursor: pending(yes("Uses the same path as every provider. Not yet run on Cursor.")),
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

/** One line per provider, above its list of limits. */
export const PROVIDER_SUMMARY: Record<ProviderId, string> = {
  claude: "Works at every access level, and J5's tools never stop to ask.",
  codex: "Works at every access level, and J5's tools never stop to ask.",
  cursor:
    "Run it in Full access. Below that, Cursor decides each tool call itself, and J5 can't show you an approval.",
  antigravity:
    "Works in Full access and below it. Six of J5's tools run through a shell command for now, and those ask for approval below Full access.",
};

export interface ProviderLimit {
  name: string;
  areaId: string;
}

export interface ProviderTally {
  counts: Record<Support, number>;
  /** Partial first, then not supported, each in page order. */
  partial: ReadonlyArray<ProviderLimit>;
  unsupported: ReadonlyArray<ProviderLimit>;
}

export function tallyProvider(provider: ProviderId): ProviderTally {
  const counts: Record<Support, number> = { yes: 0, partial: 0, no: 0 };
  const partialRows: Array<ProviderLimit> = [];
  const unsupported: Array<ProviderLimit> = [];
  for (const area of FEATURE_AREAS) {
    for (const row of area.rows) {
      const { support } = row.cells[provider];
      counts[support] += 1;
      const limit = { name: row.summaryName ?? row.name, areaId: area.id };
      if (support === "partial") partialRows.push(limit);
      if (support === "no") unsupported.push(limit);
    }
  }
  return { counts, partial: partialRows, unsupported };
}
