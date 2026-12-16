---
title: "Editing upstream files"
kind: process
---

# Editing upstream files

Read this before you edit a file upstream owns: one that upstream ships at the pin, other than the files [`FORK.md`](../../../FORK.md) says J5 owns outright (`AGENTS.md`, `README.md` and the PR template). Every line J5 changes there is carried through every upstream advance. This page says what shape the edit takes.

## Why

J5 is a tracking fork of T3. T3 ships extremely frequently and their releases are very large. To keep up with this, we need to make sure that our code is ready to accept these large, complex merges. Writing code in a way that minimizes how we touch those files and documenting it is crucial.

## Shape of a seam

1. Each place J5 touches an upstream file is an import and a call. No J5 logic is written inline.

   Before: `apps/server/src/orchestration-v2/Orchestrator.ts` carries J5's whole platform-message dispatch, 77 lines, inline (abridged):

   <!-- prettier-ignore -->
   ```ts
   const dispatchPlatformMessageRecord = Effect.fn("orchestrationV2.dispatch.platformMessageRecord")(
     function* (command, events) {
       const projection = yield* projectionStore
         .getThreadRecords(command.threadId, ["runs"])
         .pipe(mapDispatchError(command));
       const run = projection.runs.find((candidate) => candidate.id === command.runId);
       // … builds and emits a message.updated and a turn-item.updated event …
     },
   );
   ```

   After: the shape the same file already uses for persona guards. The logic lives in a J5 file; the upstream file holds the import and one call per site.

   <!-- prettier-ignore -->
   ```ts
   import { makeAgentPersonaGuards } from "../j5/agents/agentPersonaOrchestration.ts";
   // …
   yield* personaGuards.threadCreate(command);
   ```

2. Never move, wrap or re-indent upstream's lines. Hoist to a `const`, add a sibling, or return a J5 component early.

   Before: `SubagentTimelineLink` in `apps/web/src/components/chat/V2LifecycleRow.tsx` wraps upstream's tooltip in a J5 `div`, which re-indents all of upstream's lines:

   ```diff
      return (
   -    <Tooltip>
   -      <TooltipTrigger
   +    <div className="flex min-w-0 items-center gap-1">
   +      <Tooltip>
   +        <TooltipTrigger
            … every other upstream line, re-indented …
   +      <AgentRowIdentity environmentId={props.parentRef.environmentId} childThreadId={threadId} />
   +    </div>
      );
   ```

   After, as a sketch: hoist upstream's element to a `const`. One upstream line changes.

   ```diff
   -  return (
   +  const card = (
        <Tooltip>
          … upstream's lines, unchanged …
        </Tooltip>
      );
   +  return (
   +    <div className="flex min-w-0 items-center gap-1">
   +      {card}
   +      <AgentRowIdentity environmentId={props.parentRef.environmentId} childThreadId={threadId} />
   +    </div>
   +  );
   ```

3. Don't teach an upstream component a J5 mode; the caller renders a J5 component instead. Never add a required prop to an upstream component.

   Before: Skills settings opens upstream's palette with a J5 `sourcePicker`, and `apps/web/src/components/CommandPalette.tsx` branches on it in 12 places, as well as in `commandPaletteBus.ts`:

   ```tsx
   const sourcePicker = useCommandPaletteSourcePicker();
   // …
   if (sourcePicker) {
     sourcePicker.onSelect(remoteUrl);
     return;
   }
   ```

   After, as a sketch (no such dialog exists yet): `apps/web/src/j5/skills/SkillInstallerSettings.tsx` renders a J5-owned picker, and upstream's palette carries nothing for it.

   ```tsx
   <SkillSourcePickerDialog environmentId={environmentId} onSelect={setDraft} />
   ```

4. Never copy upstream's code into a J5 file. If a change must sit inside an upstream function, leave the function and add a hook.

   Before: J5 deleted upstream's 154-line `refreshWorkspaceSnapshot` from `apps/server/src/provider/ProviderRegistry.ts` and keeps a changed copy in `apps/server/src/j5/skills/skillWorkspaceRefresh.ts`. Every upstream change to the function is now a modify/delete conflict, ported by hand.

   <!-- prettier-ignore -->
   ```ts
   const { refreshWorkspaceSnapshot, getPendingWorkspaceCwds } = yield* makeSkillWorkspaceRefresh({
     instanceRegistry,
     providersRef,
     // …
   });
   ```

   After: upstream's function stays, and J5's change enters through one call, as the same file already does for a provider's skill paths:

   ```ts
   (provider) => skillPaths.resolve(provider).pipe(Effect.flatMap(applyProviderUpdateState)),
   ```

5. Add to an upstream list, registry or schema by spreading one J5-owned list, placed where position matters. Never insert entries one at a time.
6. A J5 addition never changes what upstream's callers or tests must pass. Give it a default.

## What does not belong in an upstream file

7. Don't add tests for upstream code J5 does not change. When J5 does change an upstream file, its tests go in their own J5 test file (`*.j5.test.ts` beside it, or beside the J5 code). A J5 value inside an upstream case (a brand string, a home path) stays in that case, and setup an upstream test needs before it can run at all stays in the upstream file. A J5 browser test beside an upstream one is named `*.j5.browser.test.tsx`, so the browser-test globs still match it.
8. No refactor, guard, validation, comment or test in an upstream file. A real upstream bug goes to the Giveback dispatcher. An in-place patch needs a J5 user hitting the bug now, a check of `upstream/main` first, and a link to the upstream issue or PR.
9. Rebrand only what a person or an agent reads at runtime. Provider adapters stay branded. Comments, debug logs and fixture strings that assert nothing are left as upstream wrote them.

## Recording the edit

Each upstream file that still differs from the pin beyond the display-name rebrand is listed by a case in `fork/cases/`, in the same PR ([FORK.md](../../../FORK.md#fork-cases) gives its fields). Remove paths restored to the pin from case lists. `vp run fork:check`, which `vp run check:changed` and J5 CI run, fails when a required case is missing, and when a PR grows the fork surface without the `fork-surface-increase` label. `vp run fork:why <path>` says which cases already touch a file.

## Reviewing an upstream file

For human, agent and bot reviewers. In an upstream file, ask only: could this edit be smaller, or live in a J5 file? Never request guards, null checks, retries, validation, refactors or tests there. Never ask for a J5 test to be moved into an upstream test file. A PR that shrinks the diff from the pin is good.
