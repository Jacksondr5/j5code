import { assert, it } from "@effect/vitest";

import {
  J5_ORCHESTRATION_INSTRUCTIONS,
  J5_ORCHESTRATION_SECTIONS,
} from "./orchestrationInstructions.ts";
import { PLAYBOOK_INSTRUCTIONS } from "./playbookInstructions.ts";

it("puts playbook discovery and disambiguation before staffing in the first provider section", () => {
  const first = J5_ORCHESTRATION_SECTIONS[0];
  assert.include(first, "Ordinary coding tasks need no J5 tools");
  assert.include(first, "call j5_playbook_list");
  assert.include(first, "by name in a progress message or the final reply");
  assert.include(first, "Several plausible matches");
  assert.include(first, "Wait before starting or drafting");
});

it("gives the owner a way to choose, staff, change, and finish a run", () => {
  for (const guidance of [
    "only if the configured task prompt names it",
    "Going back changes the step position and preserves the work already done",
    "spawn that persona normally",
    "preserves the assignment's scope and approvals",
    "directly, with delegate_task for independent assignments, or with a Crew from j5_propose_crew",
    "change arrangements mid-run and carry forward finished work",
    "Only the owner advances",
    "When personaRequestStatus is pending (personaRequestId is the grouped Inbox request for wider launches)",
    "use an eligible matching holder or a route within your limits",
    "wait for the server Owner's decision",
    "Revise the run copy with j5_playbook_revise only after the person asks or approves",
    "record why you skipped it",
    "call j5_playbook_cancel first, then stop other workers you assigned for the run",
    "only after every required outcome and checkpoint is satisfied",
    "give the result, verification, and remaining limitations",
    "report unresolved required work as a blocker",
  ]) {
    assert.include(PLAYBOOK_INSTRUCTIONS, guidance);
  }
});

it("replaces Crew-specific starting and movement guidance in provider instructions", () => {
  assert.include(J5_ORCHESTRATION_INSTRUCTIONS, PLAYBOOK_INSTRUCTIONS.trim());
  for (const obsolete of [
    "A playbook merely named in passing",
    "Playbooks in a Crew:",
    "the new member takes over the seat's unfinished playbook steps",
    "j5_stop_agent",
  ]) {
    assert.notInclude(J5_ORCHESTRATION_INSTRUCTIONS, obsolete);
  }
});
