import { expect, it } from "vite-plus/test";

import { readMcpAppDisplay } from "./mcpAppDisplay.ts";

it.each([
  [null, "inline"],
  ["", "inline"],
  ["Collapsed", "inline"],
  ["hidden", "inline"],
  ["inline", "inline"],
  ["collapsed", "collapsed"],
  ["off", "off"],
] as const)("reads stored %j as %s", (raw, display) => {
  expect(readMcpAppDisplay(raw)).toBe(display);
});
