import { describe, expect, it } from "vite-plus/test";

import type { ComposerCommandItem } from "../../components/chat/ComposerCommandMenu";
import { applyJ5MenuItem } from "./composerMenu.logic";

const select = (item: ComposerCommandItem, text: string, applied = true) => {
  const calls: Array<[number, number, string, string]> = [];
  const result = applyJ5MenuItem(
    item,
    { rangeStart: 0, rangeEnd: text.length },
    { value: text },
    (start, end, replacement, { expectedText }) => {
      calls.push([start, end, replacement, expectedText]);
      return applied;
    },
  );
  return { result, calls };
};

describe("applyJ5MenuItem", () => {
  it("inserts a picked playbook, agent and /playbook, and leaves upstream's items alone", () => {
    const playbook: ComposerCommandItem = {
      id: "playbook:release",
      type: "playbook",
      name: "release",
      label: "Release",
      description: "Ship it",
    };
    expect(select(playbook, "/playbook rel")).toEqual({
      result: true,
      calls: [[0, 13, "/playbook release ", "/playbook rel"]],
    });
    // The highlight clears even when the editor refuses the replacement, as before.
    expect(select(playbook, "/playbook rel", false).result).toBe(true);

    const slash = (command: "playbook" | "model"): ComposerCommandItem => ({
      id: `slash:${command}`,
      type: "slash-command",
      command,
      label: `/${command}`,
      description: "",
    });
    expect(select(slash("playbook"), "/pl")).toEqual({
      result: true,
      calls: [[0, 3, "/playbook ", "/pl"]],
    });
    expect(select(slash("model"), "/mo")).toEqual({ result: null, calls: [] });

    const agent: ComposerCommandItem = {
      id: "agent:helper",
      type: "agent",
      personaId: "helper",
      label: "Helper",
      description: "",
    };
    expect(select(agent, "@persona:he")).toEqual({
      result: true,
      calls: [[0, 11, "@persona:helper ", "@persona:he"]],
    });
    // A refused mention keeps the highlight.
    expect(select(agent, "@persona:he", false).result).toBe(false);
  });
});
