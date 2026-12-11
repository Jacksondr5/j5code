import { assert, it } from "@effect/vitest";

import { dnsDiffers, dnsFlags, dnsServers } from "./dns.ts";

it("turns J5_EVAL_DNS into --dns flags, and adds none when it is unset or blank", () => {
  for (const [value, flags] of [
    [undefined, []],
    ["", []],
    ["  , ", []],
    ["1.1.1.1", ["--dns", "1.1.1.1"]],
    ["1.1.1.1,9.9.9.9", ["--dns", "1.1.1.1", "--dns", "9.9.9.9"]],
    [" 1.1.1.1  9.9.9.9 ,", ["--dns", "1.1.1.1", "--dns", "9.9.9.9"]],
  ] as const) {
    assert.deepStrictEqual(dnsFlags(dnsServers(value)), [...flags], String(value));
  }
});

it("recreates the proxy only when its DNS servers differ from J5_EVAL_DNS", () => {
  for (const [configured, wanted, differs] of [
    ["null\n", [], false],
    ["[]\n", [], false],
    ['["1.1.1.1"]\n', ["1.1.1.1"], false],
    ["null\n", ["1.1.1.1"], true],
    ['["1.1.1.1"]\n', [], true],
    ['["1.1.1.1"]\n', ["9.9.9.9"], true],
    ['["1.1.1.1"]\n', ["1.1.1.1", "9.9.9.9"], true],
    ['["9.9.9.9","1.1.1.1"]\n', ["1.1.1.1", "9.9.9.9"], true],
  ] as const) {
    assert.strictEqual(dnsDiffers(configured, wanted), differs, `${configured} vs ${wanted}`);
  }
});
