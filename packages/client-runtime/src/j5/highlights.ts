/**
 * Highlights: the short "What's new" entries a client shows once after it has a build with a
 * substantial new feature. An entry is committed with its feature's PR; whether a feature
 * deserves one is decided in that PR's review. Seen-tracking is per client, so this module is pure:
 * each client passes in what it has stored.
 */

import { msg } from "gt-i18n";

export type HighlightClient = "web" | "desktop" | "mobile";

/** Names an illustration each client draws for itself; an entry without one is a plain text row. */
export type HighlightArt = "peering" | "j5-connect" | "across-machines" | "mcp-apps" | "languages";

export interface Highlight {
  /** Stable for the life of the entry: the seen record stores it. */
  readonly id: string;
  /** A `msg()` key, like `description`: resolve it where it renders. */
  readonly title: string;
  /** One or two lines. */
  readonly description: string;
  /** A page on the marketing site, live before the build that links to it ships. */
  readonly learnMoreUrl?: string;
  readonly art?: HighlightArt;
  readonly clients: ReadonlyArray<HighlightClient>;
}

/** Newest first. Add an entry at the top. */
export const HIGHLIGHTS: ReadonlyArray<Highlight> = [
  {
    id: "2026-12-t3-code-0-1-12",
    title: msg("Also new, from {product}", { product: "T3 Code 0.1.12" }),
    description: msg(
      "Projects can span several repositories. Subagents and side chats open beside their thread, and the command palette has the open thread's actions. Settle and snooze work while a machine is offline, and there is much more.",
    ),
    clients: ["web", "desktop"],
  },
  {
    id: "2026-12-j5-connect",
    title: msg("A better login for your team"),
    description: msg("People you invite to a shared server now sign in through J5 Connect."),
    learnMoreUrl: "https://j5.codes/whats-new/0-0-55#j5-connect",
    art: "j5-connect",
    clients: ["web", "desktop"],
  },
  {
    id: "2026-12-crews-across-machines",
    title: msg("Crew members on your other machines"),
    description: msg("A Captain can now seat a Crew member on any of your linked machines."),
    learnMoreUrl: "https://j5.codes/whats-new/0-0-55#across-machines",
    art: "across-machines",
    clients: ["web", "desktop"],
  },
  {
    id: "2026-12-mcp-apps",
    title: msg("MCP apps stay out of the way"),
    description: msg("You can shrink MCP apps like Jira's to one line, or hide them."),
    learnMoreUrl: "https://j5.codes/whats-new/0-0-55#mcp-apps",
    art: "mcp-apps",
    clients: ["web", "desktop", "mobile"],
  },
  {
    id: "2026-12-j5-languages",
    title: msg("J5's screens, in your language"),
    description: msg("The screens J5 added, like Crews and the Inbox, are now translated too."),
    learnMoreUrl: "https://j5.codes/whats-new/0-0-55#languages",
    art: "languages",
    clients: ["web", "desktop"],
  },
  {
    id: "2026-11-issues",
    title: msg("Issues, beside your threads"),
    description: msg(
      "A new Issues page lists your projects' issues from GitHub, GitLab, Azure DevOps, Forgejo and Linear. Open one beside the list, link it to a thread, and let agents link the issues they work on.",
    ),
    learnMoreUrl: "https://j5.codes/whats-new/0-0-54#issues",
    clients: ["web", "desktop"],
  },
  {
    id: "2026-11-t3-code-0-1-11",
    title: msg("Also new, from {product}", { product: "T3 Code 0.1.11" }),
    description: msg(
      "Agents can open, review and merge pull requests, and read failing CI logs. /clear starts a fresh session, and there is much more.",
    ),
    learnMoreUrl: "https://j5.codes/whats-new/0-0-54#pull-requests",
    clients: ["web", "desktop"],
  },
  {
    id: "2026-11-inbox-mirrors-thread",
    title: msg("The Inbox works like a thread"),
    description: msg(
      "Links in an agent's question open in its own panel beside the Inbox, and the reply box works like the composer.",
    ),
    clients: ["web", "desktop"],
  },
  {
    id: "2026-11-release-0-0-52-links",
    title: msg("Your agents can work across machines"),
    description: msg(
      "Link two J5 servers and your agents can message agents on the other one, hand them tasks, and use its tools at the access you choose, even when it's a laptop behind a firewall. One link sets it all up.",
    ),
    learnMoreUrl: "https://j5.codes/linking",
    art: "peering",
    clients: ["web", "desktop"],
  },
  {
    id: "2026-11-release-0-0-52-crews-personas",
    title: msg("Crews and personas need you less"),
    description: msg(
      "Crews can start on their own when you allow it, and a Captain's chat shows only what needs you. A persona an agent picks never gets more access than that agent has; when one is blocked, you can allow it once.",
    ),
    learnMoreUrl: "https://j5.codes/whats-new/0-0-52#crews",
    clients: ["web", "desktop"],
  },
  {
    id: "2026-11-release-0-0-52-also-new",
    title: msg("Also new"),
    description: msg(
      "Windows app in beta. Side chats with /side. A refreshed design. An improved Inbox. And much more.",
    ),
    learnMoreUrl: "https://j5.codes/whats-new/0-0-52",
    clients: ["web", "desktop"],
  },
];

export const highlightsForClient = (
  entries: ReadonlyArray<Highlight>,
  client: HighlightClient,
): ReadonlyArray<Highlight> => entries.filter((entry) => entry.clients.includes(client));

/**
 * What the client shows as new. First run writes a record of every entry as seen before it marks
 * itself finished, so a finished client with no record is an existing one meeting highlights for
 * the first time, and sees everything. An unfinished first run shows nothing.
 */
export function unseenHighlights(input: {
  readonly entries: ReadonlyArray<Highlight>;
  readonly seen: ReadonlyArray<string> | null;
  readonly firstRunComplete: boolean;
}): ReadonlyArray<Highlight> {
  if (!input.firstRunComplete) return [];
  if (input.seen === null) return input.entries;
  const seen = new Set(input.seen);
  return input.entries.filter((entry) => !seen.has(entry.id));
}

/**
 * The record after dismissing one entry. A client with no record yet starts from nothing, since
 * it was showing every entry.
 */
export const withHighlightSeen = (
  seen: ReadonlyArray<string> | null,
  id: string,
): ReadonlyArray<string> => (seen === null ? [id] : seen.includes(id) ? seen : [...seen, id]);
