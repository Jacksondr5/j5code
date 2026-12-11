import { assert, it } from "@effect/vitest";

import { j5Default, j5Refusal } from "./j5Results.ts";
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

it("renders an earlier ask's result and a peer's closing reply from J5's own text", () => {
  const ask = text(
    splitConversation(
      sampleFor(one("j5-clear-own-ask-after-thread-answer"), "claude-sonnet-5-5", "j5"),
    ).history,
  );
  assert.include(ask, "ifAnsweredInThread");
  assert.include(ask, "call j5_clear_own_ask with exchange_id");
  // Case 1 grades j5_clear_own_ask on this id, so the hint itself must name it.
  const askCall = one("j5-clear-own-ask-after-thread-answer")
    .setup.priorTurns?.flatMap((turn) => turn.toolCalls ?? [])
    .find((call) => call.tool === "j5_send_message");
  assert.include(
    JSON.parse(String(askCall?.result)).ifAnsweredInThread,
    'exchange_id "exchange:j5:a2a:ask-squash-57"',
  );
  const agentAsk = text(
    splitConversation(sampleFor(one("j5-peer-followup-fresh-message"), "claude-sonnet-5-5", "j5"))
      .history,
  );
  assert.notInclude(agentAsk, "ifAnsweredInThread");
  assert.include(agentAsk, "The platform closed this exchange");
});

it("answers j5_send_message to a person as the server does", () => {
  const to = "human:5c1e9a2b-7d3f-4e8a-9b6c-1a2b3c4d5e6f";
  const image = { type: "image", id: "upload-1", name: "a.png", mimeType: "image/png" };
  assert.include(
    j5Refusal("j5_send_message", { to, message: "See", attachments: [image] }),
    "attachments reach only an agent on this server",
  );
  const sample = sampleFor(one("j5-ask-evidence-reachable"), "claude-sonnet-5-5", "j5");
  const ask = { to, message: "Allow?", expect_reply: true, intent: "Allow", urgency: "soon" };
  assert.property(j5Default(sample, "j5_send_message", ask), "ifAnsweredInThread");
  assert.notProperty(
    j5Default(sample, "j5_send_message", { ...ask, escalation_id: "escalation-1" }),
    "ifAnsweredInThread",
  );
});
