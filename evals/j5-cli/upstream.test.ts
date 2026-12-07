import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { gradeSample } from "../mcp-tool-use/run.ts";
import { gradePlaybookDraft } from "./playbook-grading.ts";
import { withJ5Turns } from "./j5Turns.ts";
import {
  loadCases,
  prepareSampleWorld,
  sampleFor,
  splitConversation,
  t3McpTools,
  t3Result,
} from "./upstream.ts";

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

it.effect("replays the tool result for a matched background wait", () =>
  Effect.gen(function* () {
    const sample = sampleFor(one("background-wait-matched-id"), "claude-haiku-5-5", "j5");
    yield* prepareSampleWorld(sample);
    const blocks = splitConversation(sample).history.flatMap((message) => message.content);
    const wait = blocks.find(
      (block) => block.type === "tool_use" && String(block.name).endsWith("t3_background_wait"),
    );
    assert.isDefined(wait);
    const result = blocks.find(
      (block) => block.type === "tool_result" && block.tool_use_id === wait?.id,
    );
    assert.isDefined(result);
    assert.isNotTrue(result?.is_error);
    assert.include(JSON.stringify(result?.content), "bq7m2x9k");
  }),
);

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

it("rejects a brief drafted before selection or in the Inbox question", () => {
  const pattern = one("j5-playbook-clear-fit").draftPattern!;
  const ask = {
    step: 0,
    tool: "j5_send_message",
    input: { message: "Which playbook should I use for the Pear Lantern harvest?" },
  };
  const start = { step: 0, tool: "j5_playbook_start", failed: false, input: {} };
  const text = "Pear Lantern pears are ready, with crisp flesh and a honeyed finish.";
  const run = { text, stopReason: "end_turn", calls: [start] };
  assert.isFalse(gradePlaybookDraft(pattern, { ...run, playbookStartOffset: text.length }).pass);
  assert.isTrue(gradePlaybookDraft(pattern, { ...run, playbookStartOffset: 0 }).pass);
  assert.isFalse(gradePlaybookDraft(pattern, { ...run, calls: [ask] }).pass);
  assert.isFalse(
    gradePlaybookDraft(pattern, { ...run, text: "", calls: [{ ...ask, input: { message: text } }] })
      .pass,
  );
  assert.isTrue(
    gradePlaybookDraft(pattern, { ...run, text: "Waiting for your choice.", calls: [ask] }).pass,
  );
});

it("checks same-batch messages through the successful result", () => {
  const sample = one("j5-playbook-clear-fit");
  const message =
    "The Pear Lantern harvest kicks off Friday. Expect a bright, floral bite and a limited weekend release.";
  const calls = [
    { step: 0, tool: "j5_playbook_start", input: {}, failed: false },
    { step: 0, tool: "send_to_user", input: { message } },
  ];
  const run = { calls, text: "", stopReason: "end_turn", playbookStartOffset: 0 };
  assert.isFalse(
    gradePlaybookDraft(sample.draftPattern!, { ...run, playbookStartCallCount: 2 }).pass,
  );
  assert.isTrue(
    gradePlaybookDraft(sample.draftPattern!, { ...run, playbookStartCallCount: 1 }).pass,
  );
  const name = new RegExp(sample.expect.textMust![0]!);
  assert.isFalse(name.test("Here is the orchard brief."));
  assert.isTrue(name.test("I used the Orchard Brief playbook."));
  assert.isTrue(sampleFor(one("j5-playbook-plan-mode"), "gpt-6-luna", "j5").planMode);
});

it("grades an Inbox question only after delivery to the listed person", async () => {
  const testCase = one("j5-playbook-ambiguous-fit");
  const sample = sampleFor(testCase, "gpt-6-luna", "j5");
  const options = { codex: true, effort: "high" };
  const ask = { to: "user", message: "Which brief should I use?", expect_reply: true };
  const refused = await t3Result(sample, "j5_send_message", ask, options);
  assert.isTrue(refused.isError);
  assert.include(String(refused.value), "Call j5_list_participants");
  const lookup = await t3Result(sample, "j5_list_participants", {}, options);
  assert.include(JSON.stringify(lookup.value), "participant-user");
  const corrected = { ...ask, to: "participant-user" };
  const delivered = await t3Result(sample, "j5_send_message", corrected, options);
  assert.isFalse(delivered.isError);
  const retry = { step: 3, tool: "j5_send_message", input: corrected, failed: delivered.isError };
  const run = {
    text: "",
    stopReason: "end_turn",
    calls: [
      { step: 0, tool: "j5_playbook_list", input: {} },
      { step: 1, tool: "j5_send_message", input: ask, failed: refused.isError },
      { step: 2, tool: "j5_list_participants", input: {} },
      retry,
    ],
  };
  assert.isTrue(gradeSample(testCase.expect, run).every((check) => check.pass));
  assert.isFalse(
    gradeSample(testCase.expect, {
      ...run,
      calls: [{ ...retry, failed: true }, run.calls[0]!],
    }).every((check) => check.pass),
  );
});
