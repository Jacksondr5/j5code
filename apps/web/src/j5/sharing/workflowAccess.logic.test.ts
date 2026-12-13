import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { workflowTargetDenied } from "./workflowAccess.logic";

const personal = EnvironmentId.make("personal");
const shared = EnvironmentId.make("shared");

describe("opening Workflows", () => {
  it("never falls back to another server's access for a pinned run or file", () => {
    const allowed = new Set([personal]);
    expect(workflowTargetDenied(null, [personal, shared], allowed)).toBe(false);
    expect(workflowTargetDenied(personal, [personal, shared], allowed)).toBe(false);
    expect(workflowTargetDenied(shared, [personal, shared], allowed)).toBe(true);
    expect(workflowTargetDenied(shared, [personal], allowed)).toBe(true);
  });

  it("distinguishes no connection from connections without workflow access", () => {
    expect(workflowTargetDenied(null, [], new Set())).toBe(false);
    expect(workflowTargetDenied(null, [shared], new Set([personal]))).toBe(true);
  });
});
