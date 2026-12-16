import { msg } from "gt-react";

import type {
  SettingsPath,
  SettingsSearchItem,
  SettingsSearchScope,
} from "../../components/settings/settingsSearch";

/** J5's settings pages, spread into upstream's settings registry (`settingsSearch.ts`). */
export type J5SettingsPath =
  | "/settings/personas"
  | "/settings/skills"
  | "/settings/people"
  // Case 72: a nav entry of its own for someone who is not an Owner.
  | "/settings/open-source-licenses";

export const J5_SETTINGS_SECTION_LABELS = {
  "/settings/personas": msg("Agent Setup"),
  "/settings/skills": msg("Skills"),
  "/settings/people": msg("People"),
  "/settings/open-source-licenses": msg("Open-source licenses"),
} satisfies Record<J5SettingsPath, string>;

export const J5_SETTINGS_CATEGORY_SCOPES = {
  "/settings/personas": null,
  "/settings/skills": null,
  "/settings/people": "connections",
  "/settings/open-source-licenses": null,
} satisfies Record<J5SettingsPath, SettingsSearchScope | null>;

/** At the top of upstream's Agents nav group. */
export const J5_AGENTS_NAV_PATHS = [
  "/settings/personas",
  "/settings/skills",
] as const satisfies ReadonlyArray<SettingsPath>;

/** After Sharing & access in upstream's Connections nav group. */
export const J5_CONNECTIONS_NAV_PATHS = [
  "/settings/people",
] as const satisfies ReadonlyArray<SettingsPath>;

/** Before upstream's screen reader announcements item. */
export const J5_CHAT_SEARCH_ITEMS = [
  {
    id: "mcp-app-display",
    title: msg("MCP apps"),
    to: "/settings/chat",
    searchTerms: [msg("mcp app apps widget card iframe inline collapse collapsed hide off tool")],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

/** After upstream's notification sound item. */
export const J5_NOTIFICATION_SEARCH_ITEMS = [
  {
    id: "notification-volume",
    title: msg("Notification volume"),
    to: "/settings/general",
    searchTerms: [msg("sound audio loud quiet mute loudness alert completion input approval")],
  },
  {
    id: "completion-sound",
    title: msg("Completion sound"),
    to: "/settings/general",
    searchTerms: [
      msg("custom mp3 upload replace preview restore default work done notification audio"),
    ],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

/** Before upstream's providers item. */
export const J5_AGENT_SEARCH_ITEMS = [
  {
    id: "personas",
    title: msg("Agent Setup"),
    to: "/settings/personas",
    // "agents" stays a search hit: the library was called Agents until 2026-09-17.
    searchTerms: [
      msg(
        "personas crews playbooks agents saved agent library yaml definitions instructions runtime policy",
      ),
    ],
  },
  {
    id: "crew-auto-approve",
    title: msg("Auto-approve new Crews"),
    to: "/settings/personas",
    targetId: "crew-auto-approve",
    searchTerms: [msg("crew approval automatic roster captain")],
  },
  {
    id: "skills",
    title: msg("Skills"),
    to: "/settings/skills",
    searchTerms: [
      msg(
        "catalog groups install update source git local skills management inventory discovery installed link unlink use in shared destination",
      ),
    ],
  },
  {
    id: "people",
    title: msg("People"),
    to: "/settings/people",
    searchTerms: [msg("guests members share sharing join link devices access collaborate view")],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

const J5_HIDDEN_SEARCH_ITEMS: ReadonlySet<string> = new Set([
  // Case 77: the Mobile app row is hidden.
  "mobile-app",
  // Decision 12: guest links need T3 Connect, which J5 does not ship.
  "guest-links",
]);

export function isJ5HiddenSettingsSearchItem(item: { readonly id: string }): boolean {
  return J5_HIDDEN_SEARCH_ITEMS.has(item.id);
}
