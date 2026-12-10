import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../agents/useAgentMentionPicker", () => ({
  useAgentMentionPicker: () => ({ items: [], isPending: false, error: null }),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: null, isPending: false }),
}));
vi.mock("../state", () => ({ j5Environment: { playbookLibrary: vi.fn() } }));

import { m } from "../../i18n/messages";
import { j5BuiltInSlashCommands, j5ComposerItemReplacement } from "./composerCommandMenu";

const playbook = (label: string) =>
  ({
    id: "playbook:debugging",
    type: "playbook",
    name: "debugging",
    label,
    description: "",
  }) as const;

describe("J5's composer slash commands", () => {
  it("offers /playbook at the start of a message only", () => {
    expect(j5BuiltInSlashCommands("pl", true, m).map((item) => item.label)).toEqual(["/playbook"]);
    expect(j5BuiltInSlashCommands("", false, m)).toEqual([]);
    expect(j5BuiltInSlashCommands("mo", true, m)).toEqual([]);
  });

  it.each([
    ["the command at the start", "/playbook deb", 0, 13, playbook("Debug"), "/playbook debugging "],
    [
      "a mention mid-message",
      "Please run @playbook:deb",
      11,
      24,
      playbook("debugging"),
      "@playbook:debugging ",
    ],
    [
      "upstream's own row",
      "/mod",
      0,
      4,
      {
        id: "cmd:model",
        type: "slash-command",
        command: "model",
        label: "/model",
        description: "",
      },
      null,
    ],
  ] as const)("inserts %s", (_, draftMessage, rangeStart, rangeEnd, item, replacement) => {
    expect(j5ComposerItemReplacement(draftMessage, { rangeStart, rangeEnd }, item)).toBe(
      replacement,
    );
  });
});
