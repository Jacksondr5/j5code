export type ProviderKey = "claude" | "codex" | "cursor" | "antigravity";

export type SupportStatus = "supported" | "partial" | "unsupported" | "unverified";

export interface ProviderSummary {
  readonly key: ProviderKey;
  readonly name: string;
  readonly icon: string;
  readonly fullBleed?: boolean;
  readonly badge: string;
  readonly summary: string;
}

export interface SupportCell {
  readonly status: SupportStatus;
  readonly note?: string;
  /** Open GitHub issue number on Jacksondr5/j5code when a gap or test is still unsettled. */
  readonly issue?: number;
}

export interface FeatureRow {
  readonly feature: string;
  readonly description?: string;
  readonly cells: Readonly<Record<ProviderKey, SupportCell>>;
}

export interface FeatureSection {
  readonly id: string;
  readonly shortLabel: string;
  readonly title: string;
  readonly summary: string;
  readonly rows: ReadonlyArray<FeatureRow>;
}

export const PROVIDERS: ReadonlyArray<ProviderSummary> = [
  {
    key: "claude",
    name: "Claude Code",
    icon: "/harnesses/claude-ai-icon.svg",
    badge: "Full J5 support",
    summary:
      "Every J5 feature runs natively. Read-only and Full access personas work; Workspace-write personas are Codex-only.",
  },
  {
    key: "codex",
    name: "Codex",
    icon: "/harnesses/openai_dark.svg",
    badge: "Full J5 support",
    summary:
      "Every J5 feature runs natively, including all three persona access levels (Read-only, Workspace-write, and Full access).",
  },
  {
    key: "cursor",
    name: "Cursor",
    icon: "/harnesses/cursor_light.svg",
    badge: "Full access & Auto",
    summary:
      "All J5 tools load natively in Full access and Auto. No Supervised mode, restricted personas, quota routing, or Auto-accept edits for J5 agents.",
  },
  {
    key: "antigravity",
    name: "Antigravity",
    icon: "/harnesses/antigravity.png",
    fullBleed: true,
    badge: "Full access · 6 shell tools",
    summary:
      "All J5 workflows work in Full access. Six core J5 tools use a shell fallback, and the skill catalog and restricted personas aren't supported.",
  },
];

export const STATUS_META: Readonly<
  Record<SupportStatus, { readonly label: string; readonly legend: string }>
> = {
  supported: {
    label: "Supported",
    legend: "Works as shipped",
  },
  partial: {
    label: "Partial",
    legend: "Noted limit",
  },
  unsupported: {
    label: "Not supported",
    legend: "Not available",
  },
  unverified: {
    label: "Unsettled",
    legend: "Open issue / untested",
  },
};

const ok = (note?: string): SupportCell =>
  note === undefined ? { status: "supported" } : { status: "supported", note };

const partial = (note: string, issue?: number): SupportCell =>
  issue === undefined ? { status: "partial", note } : { status: "partial", note, issue };

const no = (note?: string, issue?: number): SupportCell => ({
  status: "unsupported",
  ...(note === undefined ? {} : { note }),
  ...(issue === undefined ? {} : { issue }),
});

const unsettled = (note: string, issue: number): SupportCell => ({
  status: "unverified",
  note,
  issue,
});

export const FEATURE_SECTIONS: ReadonlyArray<FeatureSection> = [
  {
    id: "crews",
    shortLabel: "Crews & Captains",
    title: "Crews and Captains",
    summary:
      "One Captain coordinates a roster of Peer Agents, adds or replaces seats, and retires the crew as a unit.",
    rows: [
      {
        feature: "Propose and lead a Crew",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: partial("Use Full access or Auto; Cursor blocks J5 tools in Auto-accept edits."),
          antigravity: partial("Proposing a crew and adding seats use the shell fallback.", 1571),
        },
      },
      {
        feature: "Run as a Crew member",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: partial("Refused in Auto-accept edits; use Full access or Auto."),
          antigravity: ok(),
        },
      },
      {
        feature: "Ask Captain instead of the person",
        cells: {
          claude: ok("Native question tool is suppressed."),
          codex: ok("Native question tool is suppressed."),
          cursor: partial(
            "Rule is delivered; native question tool isn't suppressed by the harness.",
          ),
          antigravity: partial(
            "Rule is delivered; native question tool isn't suppressed by the harness.",
          ),
        },
      },
      {
        feature: "Stop, archive, and replace seats",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: ok(),
        },
      },
      {
        feature: "Cross-machine Crew members",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: ok(),
        },
      },
    ],
  },
  {
    id: "personas",
    shortLabel: "Personas",
    title: "Personas",
    summary:
      "Reusable agent definitions with saved instructions, ordered model routes, access policies, and review independence.",
    rows: [
      {
        feature: "Persona instructions",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok("Carried with standing instructions (Cursor has no system-prompt channel)."),
          antigravity: ok(),
        },
      },
      {
        feature: "Model routes and reasoning levels",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok("Models without a reasoning option omit it."),
          antigravity: ok("Maps to Antigravity thinking levels."),
        },
      },
      {
        feature: "@persona picker in composer",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: ok(),
        },
      },
      {
        feature: "Independent reviewer",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: partial("Auto models report no model ID, so authors are marked partly unknown."),
          antigravity: unsettled(
            "Same-name models match in code; sibling IDs and native subagents untested.",
            1583,
          ),
        },
      },
      {
        feature: "Usage figures in persona reports",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: unsettled("Not yet checked in a live Antigravity report.", 1584),
        },
      },
    ],
  },
  {
    id: "access",
    shortLabel: "Access & approvals",
    title: "Access levels and tool approvals",
    summary:
      "How each provider enforces persona sandboxes, runtime modes, and J5's own MCP tool approvals.",
    rows: [
      {
        feature: "Full access personas",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: ok(),
        },
      },
      {
        feature: "Read-only personas",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: no("Cursor enforces only Full access for personas."),
          antigravity: no("Antigravity enforces only Full access for personas."),
        },
      },
      {
        feature: "Workspace-write personas",
        cells: {
          claude: no("Skipped at launch if listed on a persona."),
          codex: ok(),
          cursor: no("Cursor enforces only Full access for personas."),
          antigravity: no("Antigravity enforces only Full access for personas."),
        },
      },
      {
        feature: "Supervised mode",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: no("Cursor exposes no approvals; its own Auto-review decides each tool call."),
          antigravity: partial("Works; the six shell-fallback J5 tools ask for approval.", 1571),
        },
      },
      {
        feature: "Auto mode",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: partial(
            "Uses Cursor's Auto-review; needs a host where Cursor's sandbox can run (fails on some Linux VMs).",
            1628,
          ),
          antigravity: partial(
            "Native J5 tools are pre-approved; the six shell-fallback tools ask for approval.",
            1571,
          ),
        },
      },
      {
        feature: "Auto-accept edits",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: no("Cursor refuses J5 tools here; refused for Crew seats and Peer Agents."),
          antigravity: partial(
            "Native J5 tools are pre-approved; the six shell-fallback tools still ask.",
            1571,
          ),
        },
      },
      {
        feature: "Pre-approved J5 tools",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: no("Cursor's SDK exposes no approval hook."),
          antigravity: partial(
            "Pre-approved when called as MCP tools; the six shell-fallback calls ask below Full access.",
            1571,
          ),
        },
      },
    ],
  },
  {
    id: "messages",
    shortLabel: "Messages & Exchanges",
    title: "Messages and Exchanges",
    summary:
      "Ledger-backed agent-to-agent messages, open Exchanges that track owed replies, and Inbox asks.",
    rows: [
      {
        feature: "Agent-to-agent messages",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: partial("j5_send_message runs through the shell fallback.", 1571),
        },
      },
      {
        feature: "Mid-turn steering",
        cells: {
          claude: ok("Read after running tool calls finish."),
          codex: ok(),
          cursor: partial(
            "Peer messages wait until the turn ends; explicit steer can cancel running tool calls.",
          ),
          antigravity: ok("Requires Antigravity 1.5 or later."),
        },
      },
      {
        feature: "Exchanges and Inbox asks",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: ok("Sent via the j5_send_message shell fallback."),
        },
      },
      {
        feature: "Cross-server messaging (linked machines)",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: ok(),
        },
      },
      {
        feature: "Standing J5 instructions across compaction",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok("Holds after Compact, restart, and Cursor's own summarizing."),
          antigravity: unsettled(
            "Holds after manual Compact and restart; automatic compaction not yet tested.",
            1579,
          ),
        },
      },
    ],
  },
  {
    id: "delegation",
    shortLabel: "Delegation & Peers",
    title: "Delegation and Peer Agents",
    summary:
      "One-task delegates, top-level Peer Agents, and project model allowlists under Settings → Agent Setup.",
    rows: [
      {
        feature: "Delegated tasks (delegate_task)",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: partial(
            "Fast mode can still be offered when a team admin blocks it, failing in the child.",
            1632,
          ),
          antigravity: partial("Calling delegate_task uses the shell fallback.", 1571),
        },
      },
      {
        feature: "Peer Agents (j5_spawn_agent)",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: partial("Refused in Auto-accept edits; use Full access or Auto."),
          antigravity: partial("Calling j5_spawn_agent uses the shell fallback.", 1571),
        },
      },
      {
        feature: "Models for custom members (J5 agents)",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: ok(),
        },
      },
      {
        feature: "Model limits on provider-native subagents",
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
    id: "playbooks",
    shortLabel: "Playbooks",
    title: "Playbooks",
    summary: "Step-by-step YAML runs in a single thread or handed out seat by seat in a Crew.",
    rows: [
      {
        feature: "Playbooks in a Crew",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok("Full access or Auto."),
          antigravity: ok("All playbook tools run natively."),
        },
      },
      {
        feature: "Solo Playbooks",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok("Full access or Auto."),
          antigravity: unsettled(
            "Uses the same native MCP tools; solo run not yet tested live.",
            1581,
          ),
        },
      },
      {
        feature: "Playbook Author",
        cells: {
          claude: no("Codex only (requires Workspace-write access)."),
          codex: ok(),
          cursor: no("Codex only (requires Workspace-write access)."),
          antigravity: no("Codex only (requires Workspace-write access)."),
        },
      },
    ],
  },
  {
    id: "skills",
    shortLabel: "Skills",
    title: "Skills",
    summary: "Shared Git skill catalogs and per-skill links managed from Settings → Skills.",
    rows: [
      {
        feature: "J5 skill catalog (Settings → Skills)",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok("Installs to ~/.cursor/skills; listed in Settings once a project is chosen."),
          antigravity: no("Catalog doesn't install for Antigravity yet.", 1572),
        },
      },
      {
        feature: "Per-skill linking (Make available to…)",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok("Supports user and project links."),
          antigravity: no("Antigravity keeps its own skill discovery.", 1572),
        },
      },
      {
        feature: "Native skill discovery",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok("Also reads Claude and Codex skill folders."),
          antigravity: ok(),
        },
      },
    ],
  },
  {
    id: "quota",
    shortLabel: "Quota routing",
    title: "Quota routing",
    summary:
      "Automatic fallback to the next model on a persona's list when an account hits its limit.",
    rows: [
      {
        feature: "Quota-based persona fallback",
        cells: {
          claude: ok("Skips exhausted account windows with a future reset."),
          codex: ok("Skips exhausted account windows with a future reset."),
          cursor: no(
            "Left out by design; Cursor usage doesn't show whether on-demand billing is on.",
          ),
          antigravity: ok("Skips exhausted model quota buckets (Gemini, or Claude & GPT shared)."),
        },
      },
      {
        feature: "Usage limits in Settings",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: partial("Missing on accounts whose usage response omits planUsage.", 1633),
          antigravity: ok(),
        },
      },
    ],
  },
  {
    id: "platform",
    shortLabel: "Tools & workspace",
    title: "Tools, schedules, and workspace features",
    summary:
      "How J5's MCP toolset, tool cards, schedules, artifacts, PR watches, and device tools behave.",
    rows: [
      {
        feature: "Native J5 MCP tools",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: partial(
            "Six core tools exceed Antigravity's prompt budget and run through a shell command.",
            1571,
          ),
        },
      },
      {
        feature: "Tool call cards in chat",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: partial(
            "Refused MCP calls in Auto-accept edits look like successes until expanded.",
            1676,
          ),
          antigravity: partial("Shell-fallback calls appear as “Ran command”.", 1571),
        },
      },
      {
        feature: "Scheduled tasks",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: partial(
            "Creating a schedule uses the shell fallback; running works natively.",
            1571,
          ),
        },
      },
      {
        feature: "Project artifacts",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: ok(),
        },
      },
      {
        feature: "PR and issue linking and watching",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: ok(),
          antigravity: unsettled(
            "Linking and watching work; a PR event waking a thread isn't tested live yet.",
            1580,
          ),
        },
      },
      {
        feature: "Mobile device tools (Simulator / emulator)",
        cells: {
          claude: ok(),
          codex: ok(),
          cursor: unsettled("Device tools load; live device session not yet tested.", 1600),
          antigravity: unsettled("Device tools load; live device session not yet tested.", 1582),
        },
      },
    ],
  },
];

export function hasProviderDifference(row: FeatureRow): boolean {
  return PROVIDERS.some((provider) => row.cells[provider.key].status !== "supported");
}
