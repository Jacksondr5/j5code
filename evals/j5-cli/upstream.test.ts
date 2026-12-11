import { assert, it } from "@effect/vitest";
import {
  PlaybookDiscovery,
  PlaybookReadResponse,
  PlaybookSaveResponse,
  PlaybookStepResponse,
} from "@t3tools/contracts/j5";
import * as Schema from "effect/Schema";

import { withJ5Turns } from "./j5Turns.ts";
import { loadCases, sampleFor, splitConversation, t3McpTools } from "./upstream.ts";

const one = (id: string, catalog: "j5" | "upstream" = "j5") => {
  const [testCase] = loadCases([id], catalog);
  if (testCase === undefined) throw new Error(`No case ${id}.`);
  return testCase;
};
const text = (history: ReturnType<typeof splitConversation>["history"]) =>
  JSON.stringify(history.flatMap((message) => message.content));

it("splits earlier turns from the live prompt and drops the template's own context", () => {
  const testCase = one("review-round-uses-thread-send");
  const { history, prompt } = splitConversation(sampleFor(testCase, "claude-sonnet-5-5", "j5"));
  assert.strictEqual(prompt, testCase.prompt);
  assert.include(text(history), "Sol round 1 is back");
  assert.notInclude(text(history), testCase.prompt);
  assert.notInclude(text(history), "# gitStatus");
});

it("keeps a case's own notes in the earlier turns", () => {
  const testCase = loadCases([], "upstream").find(
    ({ setup }) => setup.context !== undefined && (setup.priorTurns ?? []).length === 0,
  );
  if (testCase?.setup.context === undefined) throw new Error("No case with context.");
  const { history } = splitConversation(sampleFor(testCase, "claude-sonnet-5-5", "j5"));
  assert.include(text(history), JSON.stringify(testCase.setup.context).slice(1, 40));
});

it("runs J5's version of a case in place of the upstream one it replaces", () => {
  const ids = (catalog: "j5" | "upstream") => loadCases([], catalog).map(({ id }) => id);
  assert.include(ids("j5"), "j5-tt-thread-in-another-project");
  assert.notInclude(ids("j5"), "tt-thread-in-another-project");
  assert.include(ids("upstream"), "tt-thread-in-another-project");
  assert.notInclude(ids("upstream"), "j5-tt-thread-in-another-project");
  assert.include(ids("j5"), "j5-settle-after-merge-on-wake");
  assert.notInclude(ids("j5"), "settle-after-merge-on-wake");
});

it("lists each catalog's tools by their own visibility rules", () => {
  const names = (id: string, catalog: "j5" | "upstream") =>
    t3McpTools(one(id, catalog), catalog).map(({ name }) => name);
  const top = names("review-round-uses-thread-send", "j5");
  assert.include(top, "j5_spawn_agent");
  assert.notInclude(top, "t3_thread_launch");
  assert.notInclude(top, "t3_thread_send");
  assert.include(names("review-round-uses-thread-send", "upstream"), "t3_thread_send");
  const child = loadCases([], "j5").find(({ setup }) => setup.role === "delegated-child");
  if (child === undefined) throw new Error("No delegated-child case.");
  assert.isBelow(t3McpTools(child, "j5").length, top.length);
});

it("refuses a case with a {{j5:...}} placeholder left unfilled", () => {
  const testCase = one("crew-member-prep");
  const raw = { j5Turns: {} };
  assert.throws(
    () => withJ5Turns({ ...testCase, prompt: "{{j5:firstTurn}}" }, {}),
    /crew-member-prep/,
  );
  const setup = { ...testCase.setup, context: "{{j5:firstTurn}}" };
  assert.throws(() => withJ5Turns({ ...testCase, setup }, raw), /crew-member-prep/);
});

it("answers playbook tools in the shape of their real results", () => {
  const schemas: Readonly<Record<string, Schema.Top>> = {
    j5_playbook_list: PlaybookDiscovery,
    j5_playbook_read: PlaybookReadResponse,
    j5_playbook_save: PlaybookSaveResponse,
  };
  const results = loadCases([], "j5").flatMap(({ id, setup }) => [
    ...Object.entries(setup.mocks ?? {}).flatMap(([tool, mock]) =>
      typeof mock === "object" &&
      mock !== null &&
      "$sequence" in mock &&
      Array.isArray(mock.$sequence)
        ? mock.$sequence.map((value: unknown) => ({ id, tool, value }))
        : [{ id, tool, value: mock }],
    ),
    ...(setup.priorTurns ?? []).flatMap((turn) =>
      (turn.toolCalls ?? []).map(({ tool, result }) => ({ id, tool, value: result })),
    ),
  ]);
  const playbook = results.filter(({ tool }) => tool.startsWith("j5_playbook_"));
  assert.isNotEmpty(playbook);
  const misshapen = playbook.flatMap(({ id, tool, value }) =>
    Schema.is(schemas[tool] ?? PlaybookStepResponse)(value) ? [] : [`${id}: ${tool}`],
  );
  assert.deepStrictEqual(misshapen, []);
});
