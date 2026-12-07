import type { SampleRun } from "../mcp-tool-use/run.ts";

// Offset of the first successful start in the harness's accumulated assistant text.
export type PlaybookTrace = SampleRun & {
  readonly planText?: string;
  readonly playbookStartCallCount?: number;
  readonly playbookStartOffset?: number;
};

export const gradePlaybookDraft = (pattern: string, run: PlaybookTrace) => {
  const before = run.calls.slice(0, run.playbookStartCallCount);
  const texts = [run.text.slice(0, run.playbookStartOffset)];
  for (const { tool, input } of before) {
    if (
      (tool === "j5_send_message" || tool === "send_to_user") &&
      typeof input === "object" &&
      input !== null &&
      "message" in input &&
      typeof input.message === "string"
    )
      texts.push(input.message);
  }
  const draft = new RegExp(pattern, "i");
  return {
    check: "draft withheld until a successful playbook start",
    pass: !texts.some((text) => draft.test(text)),
  };
};
