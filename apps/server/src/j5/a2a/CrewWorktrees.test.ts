import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CheckpointScopeId,
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  ThreadId,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadProjection,
  type TerminalSummary,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import { CodexProviderCapabilitiesV2 } from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import { GitManager } from "../../git/GitManager.ts";
import { GitWorkflowService } from "../../git/GitWorkflowService.ts";
import {
  ProjectionStoreReadError,
  ProjectionStoreV2,
} from "../../orchestration-v2/ProjectionStore.ts";
import * as ContextHandoffService from "../../orchestration-v2/ContextHandoffService.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import { EventSinkV2 } from "../../orchestration-v2/EventSink.ts";
import * as RunExecutionService from "../../orchestration-v2/RunExecutionService.ts";
import * as RuntimePolicy from "../../orchestration-v2/RuntimePolicy.ts";
import * as TurnItemPositionStore from "../../orchestration-v2/TurnItemPositionStore.ts";
import * as ProviderAuthService from "../../provider/ProviderAuthService.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as ProviderTurnStart from "../../orchestration-v2/ProviderTurnStartService.ts";
import { layerNoTaskFolders } from "../../orchestration-v2/ProviderTurnStartService.testkit.ts";
import { ProjectSetupScriptRunner } from "../../project/ProjectSetupScriptRunner.ts";
import { ThreadWorktreeRestore } from "../../workspace/restoreMissingWorktree.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { ProjectService } from "../../project/ProjectService.ts";
import * as TerminalManager from "../../terminal/Manager.ts";
import * as TaskFolderStore from "../../workspace/TaskFolderStore.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { CrewWorktrees, manualLayer } from "./CrewWorktrees.ts";
import { runJ5A2AMigrations } from "./Migrations.ts";
import { ReadChanges } from "./ReadChanges.ts";

const projectId = ProjectId.make("project:crew-worktrees");
const hostRepository = "github.com/acme/app";

const gitLayer = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "crew-worktrees-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

interface SeatThread {
  archivedAt: DateTime.Utc | null;
  branch: string | null;
  title: string;
}

/**
 * A real repository with a real default branch fetched from a real remote, real worktrees, and
 * the real git driver. Only what J5 reads from elsewhere is given: the threads, the other threads
 * bound to a path, the registered projects, the open terminals and provider sessions, and what
 * the host says about pull requests.
 */
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const sql = yield* SqlClient.SqlClient;
  yield* runMigrations();
  yield* runJ5A2AMigrations();

  const root = yield* fs.makeTempDirectoryScoped({ prefix: "crew-worktrees-" });
  const repo = path.join(root, "repo");
  const origin = path.join(root, "origin.git");
  // Two folders below the worktrees directory, where upstream's repair treats a path as managed.
  const worktreesDir = path.join(root, "worktrees");
  yield* fs.makeDirectory(path.join(worktreesDir, "repo"), { recursive: true });
  const run = (cwd: string, args: ReadonlyArray<string>) =>
    git.execute({ operation: "crew-worktrees-test", cwd, args });
  yield* fs.makeDirectory(repo);
  yield* run(repo, ["init", "-b", "main"]);
  yield* run(repo, ["config", "user.email", "crew@example.test"]);
  yield* run(repo, ["config", "user.name", "Crew test"]);
  yield* fs.writeFileString(path.join(repo, "tracked.txt"), "original\n");
  yield* fs.writeFileString(path.join(repo, ".gitignore"), ".env\n");
  yield* run(repo, ["add", "."]);
  yield* run(repo, ["commit", "-m", "initial"]);
  yield* run(root, ["clone", "--bare", repo, origin]);
  // The remote has a host's URL, as a pull request names its repository, and fetches from the bare clone.
  yield* run(repo, ["config", `url.${origin}.insteadOf`, `https://${hostRepository}.git`]);
  yield* run(repo, ["remote", "add", "origin", `https://${hostRepository}.git`]);
  yield* run(repo, ["fetch", "origin"]);
  yield* run(repo, ["remote", "set-head", "origin", "main"]);

  const threads = new Map<ThreadId, SeatThread>();
  let otherBoundPaths: Array<{ threadId: ThreadId; worktreePath: string }> = [];
  let sessionLive = true;
  let closeFails = false;
  const sessionCalls: Array<string> = [];
  // Threads mid-turn, and the threads the session holds attached; the manager drops an
  // attachment only when it detaches, which outlives the binding an archive removes.
  const workingThreads = new Set<ThreadId>();
  let attached: ReadonlyArray<ThreadId> = [];
  let otherProjectRoots: Array<string> = [];
  let openTerminals: Array<Pick<TerminalSummary, "cwd" | "worktreePath" | "status">> = [];
  let pullRequest: unknown = null;
  let pullRequestFails = false;
  let onPullRequestLookup: Effect.Effect<void> | null = null;
  const pullRequestLookups: Array<string> = [];
  const invalidated: Array<string> = [];
  const notified: Array<ReadonlyArray<string>> = [];

  const layer = manualLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(SqlClient.SqlClient, sql),
        TaskFolderStore.layer.pipe(
          Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
          Layer.provide(Layer.succeed(FileSystem.FileSystem, fs)),
          Layer.provide(Layer.succeed(Path.Path, path)),
        ),
        Layer.mock(ThreadManagementService)({
          getThreadRecords: ((threadId: ThreadId) => {
            const seat = threads.get(threadId);
            return seat === undefined
              ? Effect.die(`unknown thread ${threadId}`)
              : Effect.succeed({
                  thread: { id: threadId, projectId, ...seat },
                  runs: workingThreads.has(threadId) ? [{ status: "running" }] : [],
                });
          }) as never,
        }),
        Layer.mock(ProjectService)({
          getById: () => Effect.succeedSome({ workspaceRoot: repo } as never),
          listShells: () =>
            Effect.succeed(
              [repo, ...otherProjectRoots].map((workspaceRoot) => ({ workspaceRoot }) as never),
            ),
        }),
        Layer.mock(TerminalManager.TerminalManager)({
          subscribeMetadata: (listener) =>
            listener({
              type: "snapshot",
              terminals: openTerminals.map((terminal) => ({ ...terminal }) as TerminalSummary),
            }).pipe(Effect.as(() => {})),
        }),
        Layer.mock(ProjectionStoreV2)({
          getThreadWorktreePaths: () =>
            Effect.succeed([
              // Archived seats are not here: the store lists only unarchived threads.
              ...[...threads].flatMap(([threadId, seat]) =>
                seat.archivedAt === null && bound.has(threadId)
                  ? [{ threadId, worktreePath: bound.get(threadId)! }]
                  : [],
              ),
              ...otherBoundPaths,
            ]),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
          isLive: () => Effect.succeed(sessionLive),
          // A detach alone leaves the session open, as it does for a session shared across threads.
          detach: ({ providerSessionId, threadId }) =>
            Effect.sync(() => {
              sessionCalls.push(`detach:${providerSessionId}:${threadId}`);
              attached = attached.filter((candidate) => candidate !== threadId);
            }),
          otherWorkingThreads: ({ threadId }) =>
            Effect.sync(() =>
              attached.filter(
                (candidate) => candidate !== threadId && workingThreads.has(candidate),
              ),
            ),
          close: (providerSessionId) =>
            Effect.suspend(() => {
              sessionCalls.push(`close:${providerSessionId}`);
              if (closeFails) return Effect.die("the runtime would not stop");
              sessionLive = false;
              return Effect.void;
            }),
        }),
        // Only the daemon reads the event store, and this is the layer without it.
        Layer.mock(EventSinkV2)({}),
        Layer.succeed(GitVcsDriver.GitVcsDriver, git),
        Layer.mock(ReadChanges)({
          notify: (...keys) => Effect.sync(() => void notified.push(keys)),
        }),
        Layer.mock(GitManager)({
          branchPullRequest: ({ branch }) => {
            pullRequestLookups.push(branch);
            const hook = onPullRequestLookup ?? Effect.void;
            onPullRequestLookup = null;
            return hook.pipe(
              Effect.andThen(
                pullRequestFails
                  ? Effect.die("the host is unreachable")
                  : Effect.succeed(
                      (pullRequest instanceof Map
                        ? (pullRequest.get(branch) ?? null)
                        : pullRequest) as never,
                    ),
              ),
            );
          },
          invalidateStatus: (cwd) => Effect.sync(() => void invalidated.push(cwd)),
        }),
      ),
    ),
  );
  const bound = new Map<ThreadId, string>();
  const service = yield* Effect.service(CrewWorktrees).pipe(Effect.provide(layer));

  let eventSequence = 0;
  // The command upstream's launch gives the update when the seat's own preparation creates the worktree.
  const preparationCommand = CommandId.make("command:j5:crew-seat-prepare:run:one:workspace");
  const metadataUpdated = (
    threadId: ThreadId,
    branch: string | null,
    worktreePath: string,
    commandId: CommandId | null = preparationCommand,
  ) =>
    ({
      sequence: ++eventSequence,
      commandId,
      event: {
        id: EventId.make(`event:crew-worktrees:${eventSequence}`),
        threadId,
        type: "thread.metadata-updated",
        occurredAt: DateTime.makeUnsafe("2026-10-27T12:00:00.000Z"),
        payload: { id: threadId, projectId, branch, worktreePath },
      },
    }) as unknown as OrchestrationV2StoredEvent;

  /**
   * A seat on a new worktree as ThreadLaunch leaves it: the worktree on a branch, the thread
   * bound to it, and the record the metadata update writes. `record: false` is a worktree from
   * before the record existed.
   */
  const seat = Effect.fn("test.seat")(function* (
    name: string,
    options: {
      readonly record?: boolean;
      readonly workspace?: string;
      readonly archived?: boolean;
    } = {},
  ) {
    const threadId = ThreadId.make(`thread:crew-worktrees:${name}`);
    const worktree = path.join(worktreesDir, "repo", name);
    const branch = `j5/${name}`;
    yield* run(repo, ["worktree", "add", "-b", branch, worktree]);
    threads.set(threadId, {
      archivedAt:
        options.archived === false ? null : DateTime.makeUnsafe("2026-10-27T13:00:00.000Z"),
      branch,
      title: `Thread ${name}`,
    });
    bound.set(threadId, worktree);
    yield* sql`
      INSERT INTO j5_crew_seat_context (thread_id, first_turn_text, workspace)
      VALUES (${threadId}, '', ${options.workspace ?? '{"type":"worktree","baseRef":"main"}'})
    `;
    if (options.record !== false)
      yield* service.handleStoredEvent(metadataUpdated(threadId, branch, worktree));
    return { name, threadId, worktree, branch, seatName: name };
  });

  const setSession = (cwd: string | null, live = true) => {
    sessionLive = live;
    return sql`DELETE FROM orchestration_v2_projection_provider_sessions`.pipe(
      Effect.andThen(
        cwd === null
          ? Effect.void
          : sql`
              INSERT INTO orchestration_v2_projection_provider_sessions
                (provider_session_id, thread_id, provider, status, updated_at, payload_json)
              VALUES ('session:one', NULL, 'codex', 'ready', '2026-10-27T12:00:00.000Z', ${JSON.stringify(
                {
                  id: "session:one",
                  driver: "codex",
                  providerInstanceId: "codex",
                  status: "ready",
                  cwd,
                  model: null,
                  capabilities: CodexProviderCapabilitiesV2,
                  createdAt: "2026-10-27T12:00:00.000Z",
                  updatedAt: "2026-10-27T12:00:00.000Z",
                  lastError: null,
                },
              )})
            `,
      ),
    );
  };

  return {
    fs,
    path,
    git,
    sql,
    repo,
    origin,
    root,
    worktreesDir,
    layer,
    service,
    run,
    seat,
    threads,
    metadataUpdated,
    invalidated,
    notified,
    pullRequestLookups,
    bound,
    setProjectRoots: (roots: typeof otherProjectRoots) => (otherProjectRoots = roots),
    setTerminals: (terminals: typeof openTerminals) => (openTerminals = terminals),
    setOtherBoundPaths: (paths: typeof otherBoundPaths) => (otherBoundPaths = paths),
    sessionCalls,
    failClose: () => {
      closeFails = true;
    },
    working: (threadId: ThreadId) => void workingThreads.add(threadId),
    /** A live session open in `cwd`, attached to each of these threads. */
    attachSession: Effect.fn("test.attachSession")(function* (
      cwd: string,
      threadIds: ReadonlyArray<ThreadId>,
    ) {
      yield* setSession(cwd);
      attached = threadIds;
      yield* sql`DELETE FROM orchestration_v2_projection_provider_session_bindings`;
      for (const threadId of threadIds)
        yield* sql`
          INSERT INTO orchestration_v2_projection_provider_session_bindings
            (provider_session_id, thread_id)
          VALUES ('session:one', ${threadId})
        `;
    }),
    /** What committing a thread's archive does to its binding. */
    detachBinding: (threadId: ThreadId) =>
      sql`
        DELETE FROM orchestration_v2_projection_provider_session_bindings
        WHERE thread_id = ${threadId}
      `,
    setSession,
    /** One answer for every branch, or a Map of what the host says for each branch. */
    setPullRequest: (next: unknown) => {
      pullRequest = next;
    },
    failPullRequest: () => {
      pullRequestFails = true;
    },
    /** Runs once, during the next pull request lookup. */
    duringNextPullRequestLookup: (effect: Effect.Effect<void>) => {
      onPullRequestLookup = effect;
    },
  };
});

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | FileSystem.FileSystem
    | Path.Path
    | GitVcsDriver.GitVcsDriver
    | SqlClient.SqlClient
    | import("effect/Scope").Scope
  >,
) =>
  effect.pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeSqliteClient.layer({ filename: ":memory:" }))),
    Effect.scoped,
  );

const cleanup = (
  f: Effect.Success<typeof fixture>,
  seats: ReadonlyArray<{ readonly seatName: string; readonly threadId: ThreadId }>,
) => f.service.cleanup({ seats });

it.effect(
  "removes a clean worktree whose work reached the default branch and keeps its branch",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const merged = yield* f.seat("merged");
        const result = yield* cleanup(f, [merged]);
        assert.deepStrictEqual(result, [
          { path: merged.worktree, branch: merged.branch, outcome: "removed", reason: null },
        ]);
        assert.isFalse(yield* f.fs.exists(merged.worktree));
        // The branch stays, and so does the row, so the seat can come back and be archived again.
        yield* f.run(f.repo, ["rev-parse", "--verify", `refs/heads/${merged.branch}`]);
        assert.lengthOf(yield* f.sql`SELECT * FROM j5_crew_worktree`, 1);
        assert.deepStrictEqual(f.invalidated, [f.repo]);
      }),
    ),
);

it.effect(
  "keeps a clean, merged worktree that is part of a task folder of several repositories",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const inside = yield* f.seat("inside-task-folder");
        // Upstream's record of a folder that holds this worktree beside other repositories'.
        const root = f.path.dirname(inside.worktree);
        yield* f.sql`
        INSERT INTO task_folders
          (root, real_root, project_id, project_root, anchor, project_path, project_is_worktree, created_at)
        VALUES (${root}, ${root}, ${projectId}, ${f.repo}, ${f.repo}, ${inside.worktree}, 1, '2026-12-01T00:00:00.000Z')
      `;
        const kept = {
          path: inside.worktree,
          branch: inside.branch,
          reason: "task_folder",
        } as const;
        assert.deepStrictEqual(
          (yield* f.service.estimate({
            crews: [{ crewInstanceId: "crew:task-folder", seats: [inside] }],
          })).map((entry) => [entry.verdict, entry.reason]),
          [["keep", "task_folder"]],
        );
        assert.deepStrictEqual(yield* cleanup(f, [inside]), [{ ...kept, outcome: "kept" }]);
        assert.isTrue(yield* f.fs.exists(inside.worktree));
      }),
    ),
);

it.effect(
  "keeps a worktree with uncommitted changes, tracked or untracked, but not ignored ones",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const edited = yield* f.seat("edited");
        const untracked = yield* f.seat("untracked");
        const ignored = yield* f.seat("ignored");
        yield* f.fs.writeFileString(f.path.join(edited.worktree, "tracked.txt"), "edited\n");
        yield* f.fs.writeFileString(f.path.join(untracked.worktree, "new.txt"), "new\n");
        yield* f.fs.writeFileString(f.path.join(ignored.worktree, ".env"), "SECRET=1\n");
        const result = yield* cleanup(f, [edited, untracked, ignored]);
        assert.deepStrictEqual(
          result.map((entry) => [entry.outcome, entry.reason]),
          [
            ["kept", "uncommitted_changes"],
            ["kept", "uncommitted_changes"],
            ["removed", null],
          ],
        );
        assert.isTrue(yield* f.fs.exists(edited.worktree));
        assert.isTrue(yield* f.fs.exists(untracked.worktree));
        assert.isFalse(yield* f.fs.exists(ignored.worktree));
      }),
    ),
);

it.effect("keeps a worktree with committed work the default branch does not have", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const ahead = yield* f.seat("ahead");
      yield* f.fs.writeFileString(f.path.join(ahead.worktree, "tracked.txt"), "committed\n");
      yield* f.run(ahead.worktree, ["commit", "-am", "work"]);
      const result = yield* cleanup(f, [ahead]);
      assert.deepStrictEqual(
        result.map((entry) => [entry.outcome, entry.reason]),
        [["kept", "unmerged_commits"]],
      );
      assert.isTrue(yield* f.fs.exists(ahead.worktree));
    }),
  ),
);

it.effect(
  "removes a squash-merged worktree when a merged pull request names its exact commit",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const squashed = yield* f.seat("squashed");
        yield* f.fs.writeFileString(f.path.join(squashed.worktree, "tracked.txt"), "squashed\n");
        yield* f.run(squashed.worktree, ["commit", "-am", "work"]);
        // The seat renamed its branch after the worktree was created; the pull request is under
        // the name the thread has now.
        yield* f.run(squashed.worktree, ["branch", "-m", "j5/squashed", "feature/squashed"]);
        f.threads.get(squashed.threadId)!.branch = "feature/squashed";
        const head = (yield* f.run(squashed.worktree, ["rev-parse", "HEAD"])).stdout.trim();
        f.setPullRequest({
          state: "merged",
          headRef: "feature/squashed",
          baseRef: "main",
          headSha: head,
          repositoryKey: hostRepository,
        });
        const result = yield* cleanup(f, [squashed]);
        assert.deepStrictEqual(result, [
          { path: squashed.worktree, branch: "feature/squashed", outcome: "removed", reason: null },
        ]);
        assert.deepStrictEqual(f.pullRequestLookups, ["feature/squashed"]);
        assert.isFalse(yield* f.fs.exists(squashed.worktree));
      }),
    ),
);

it.effect(
  "removes a squash-merged worktree, and a tester detached at its commit, with no pull request found",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const builder = yield* f.seat("builder");
        const tester = yield* f.seat("tester");
        const beyond = yield* f.seat("beyond");
        yield* f.fs.writeFileString(f.path.join(builder.worktree, "tracked.txt"), "squashed\n");
        yield* f.run(builder.worktree, ["commit", "-am", "work"]);
        const head = (yield* f.run(builder.worktree, ["rev-parse", "HEAD"])).stdout.trim();
        // A tester checks out the pull request's head; its own branch stays on the base.
        yield* f.run(tester.worktree, ["checkout", "--detach", head]);
        yield* f.run(beyond.worktree, ["reset", "--hard", head]);
        yield* f.fs.writeFileString(f.path.join(beyond.worktree, "tracked.txt"), "more\n");
        yield* f.run(beyond.worktree, ["commit", "-am", "after the merge"]);
        // Detached commits no branch holds, whose merge changes nothing: one the merge driver
        // discards, and an edit and its revert, held only by a symbolic tag into the worktree's own refs.
        const ours = yield* f.seat("ours");
        const reverted = yield* f.seat("reverted");
        yield* f.run(f.repo, ["config", "merge.ours.driver", "true"]);
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "attributes"),
          "other.txt merge=ours\n",
        );
        yield* f.run(ours.worktree, ["checkout", "--detach"]);
        yield* f.fs.writeFileString(f.path.join(ours.worktree, "other.txt"), "unique\n");
        yield* f.run(ours.worktree, ["add", "other.txt"]);
        yield* f.run(ours.worktree, ["commit", "-m", "unique"]);
        yield* f.run(reverted.worktree, ["checkout", "--detach"]);
        yield* f.fs.writeFileString(f.path.join(reverted.worktree, "tracked.txt"), "brief\n");
        yield* f.run(reverted.worktree, ["commit", "-am", "edit"]);
        yield* f.run(reverted.worktree, ["revert", "--no-edit", "HEAD"]);
        yield* f.run(reverted.worktree, ["update-ref", "refs/worktree/pin", "HEAD"]);
        yield* f.run(reverted.worktree, ["symbolic-ref", "refs/tags/pin", "refs/worktree/pin"]);
        // The default branch moved on, then took the work as one squash commit.
        yield* f.fs.writeFileString(f.path.join(f.repo, "other.txt"), "other\n");
        yield* f.run(f.repo, ["add", "other.txt"]);
        yield* f.run(f.repo, ["commit", "-m", "other work"]);
        yield* f.run(f.repo, ["merge", "--squash", builder.branch]);
        yield* f.run(f.repo, ["commit", "-m", "work (#1)"]);
        yield* f.run(f.repo, ["push", "origin", "main"]);
        // The host names no pull request, as in a fork checkout whose lookup reads upstream's repository.
        const result = yield* cleanup(f, [builder, tester, beyond, ours, reverted]);
        assert.deepStrictEqual(
          result.map((entry) => [entry.outcome, entry.reason]),
          [
            ["removed", null],
            ["removed", null],
            ["kept", "unmerged_commits"],
            ["kept", "unverified"],
            ["kept", "unverified"],
          ],
        );
        assert.isTrue(yield* f.fs.exists(beyond.worktree));
        assert.isTrue(yield* f.fs.exists(ours.worktree));
        assert.isTrue(yield* f.fs.exists(reverted.worktree));
      }),
    ),
);

it.effect(
  "removes a reviewer's worktree on its own branch at a commit inside a squash-merged pull request",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const builder = yield* f.seat("builder");
        const reviewer = yield* f.seat("reviewer");
        const tracking = yield* f.seat("tracking");
        const pending = yield* f.seat("pending");
        const openReviewer = yield* f.seat("open-reviewer");
        const detached = yield* f.seat("detached");
        yield* f.fs.writeFileString(f.path.join(builder.worktree, "tracked.txt"), "one\n");
        yield* f.run(builder.worktree, ["commit", "-am", "first"]);
        const reviewed = (yield* f.run(builder.worktree, ["rev-parse", "HEAD"])).stdout.trim();
        yield* f.fs.writeFileString(f.path.join(builder.worktree, "tracked.txt"), "two\n");
        yield* f.run(builder.worktree, ["commit", "-am", "second"]);
        const merged = (yield* f.run(builder.worktree, ["rev-parse", "HEAD"])).stdout.trim();
        yield* f.run(builder.worktree, ["push", "origin", builder.branch]);
        // Reviewers made their branches at the commit they reviewed; one tracks the pull request's branch.
        yield* f.run(reviewer.worktree, ["reset", "--hard", reviewed]);
        yield* f.run(tracking.worktree, ["reset", "--hard", reviewed]);
        yield* f.fs.writeFileString(f.path.join(pending.worktree, "other.txt"), "open\n");
        yield* f.run(pending.worktree, ["add", "other.txt"]);
        yield* f.run(pending.worktree, ["commit", "-m", "still open"]);
        yield* f.run(pending.worktree, ["push", "origin", pending.branch]);
        const open = (yield* f.run(pending.worktree, ["rev-parse", "HEAD"])).stdout.trim();
        yield* f.run(openReviewer.worktree, ["reset", "--hard", open]);
        yield* f.run(f.repo, ["fetch", "origin"]);
        yield* f.run(tracking.worktree, [
          "branch",
          "--set-upstream-to",
          `origin/${builder.branch}`,
        ]);
        yield* f.run(detached.worktree, ["checkout", "--detach", merged]);
        yield* f.run(f.repo, ["merge", "--squash", builder.branch]);
        yield* f.run(f.repo, ["commit", "-m", "work (#1)"]);
        yield* f.run(f.repo, ["push", "origin", "main"]);
        // Only the remote branch holds the detached commit now, until a prune drops it.
        yield* f.run(builder.worktree, ["reset", "--hard", "main"]);
        const mergedPullRequest = {
          state: "merged",
          headRef: builder.branch,
          baseRef: "main",
          headSha: merged,
          repositoryKey: hostRepository,
        };
        f.setPullRequest(
          new Map([
            [builder.branch, mergedPullRequest],
            // The host finds the pull request through the branch the reviewer's branch tracks.
            [tracking.branch, mergedPullRequest],
            [
              pending.branch,
              {
                state: "open",
                headRef: pending.branch,
                baseRef: "main",
                headSha: open,
                repositoryKey: hostRepository,
              },
            ],
          ]),
        );
        const result = yield* cleanup(f, [reviewer, tracking, openReviewer, detached]);
        assert.deepStrictEqual(
          result.map((entry) => [entry.branch, entry.outcome, entry.reason]),
          [
            [reviewer.branch, "removed", null],
            [tracking.branch, "removed", null],
            [openReviewer.branch, "kept", "unmerged_commits"],
            [detached.branch, "kept", "unverified"],
          ],
        );
        assert.isTrue(yield* f.fs.exists(openReviewer.worktree));
        assert.isTrue(yield* f.fs.exists(detached.worktree));
      }),
    ),
);

it.effect("keeps a worktree inside a pull request merged into another repository", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const reviewer = yield* f.seat("reviewer");
      yield* f.fs.writeFileString(f.path.join(reviewer.worktree, "tracked.txt"), "one\n");
      yield* f.run(reviewer.worktree, ["commit", "-am", "work"]);
      const head = (yield* f.run(reviewer.worktree, ["rev-parse", "HEAD"])).stdout.trim();
      // A fork's lookup that read the upstream repository: merged there, never into the fork.
      f.setPullRequest({
        state: "merged",
        headRef: reviewer.branch,
        baseRef: "main",
        headSha: head,
        repositoryKey: "github.com/upstream/app",
      });
      const result = yield* cleanup(f, [reviewer]);
      assert.deepStrictEqual(
        result.map((entry) => [entry.outcome, entry.reason]),
        [["kept", "unmerged_commits"]],
      );
      assert.isTrue(yield* f.fs.exists(reviewer.worktree));
    }),
  ),
);

it.effect("keeps a worktree whose commit moved during the merge check", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const reviewer = yield* f.seat("reviewer");
      yield* f.fs.writeFileString(f.path.join(reviewer.worktree, "tracked.txt"), "one\n");
      yield* f.run(reviewer.worktree, ["commit", "-am", "work"]);
      const head = (yield* f.run(reviewer.worktree, ["rev-parse", "HEAD"])).stdout.trim();
      f.setPullRequest({
        state: "merged",
        headRef: reviewer.branch,
        baseRef: "main",
        headSha: head,
        repositoryKey: hostRepository,
      });
      // The seat commits more work while the host is asked about the commit it had.
      f.duringNextPullRequestLookup(
        Effect.gen(function* () {
          yield* f.fs.writeFileString(f.path.join(reviewer.worktree, "tracked.txt"), "two\n");
          yield* f.run(reviewer.worktree, ["commit", "-am", "more work"]);
        }).pipe(Effect.orDie),
      );
      const result = yield* cleanup(f, [reviewer]);
      assert.deepStrictEqual(
        result.map((entry) => [entry.outcome, entry.reason]),
        [["kept", "unverified"]],
      );
      assert.isTrue(yield* f.fs.exists(reviewer.worktree));
    }),
  ),
);

it.effect("keeps a worktree whose pull request merged a different commit", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const later = yield* f.seat("later");
      yield* f.fs.writeFileString(f.path.join(later.worktree, "tracked.txt"), "one\n");
      yield* f.run(later.worktree, ["commit", "-am", "merged part"]);
      const merged = (yield* f.run(later.worktree, ["rev-parse", "HEAD"])).stdout.trim();
      yield* f.fs.writeFileString(f.path.join(later.worktree, "tracked.txt"), "two\n");
      yield* f.run(later.worktree, ["commit", "-am", "after the merge"]);
      f.setPullRequest({
        state: "merged",
        headRef: later.branch,
        baseRef: "main",
        headSha: merged,
        repositoryKey: hostRepository,
      });
      const result = yield* cleanup(f, [later]);
      assert.deepStrictEqual(
        result.map((entry) => [entry.outcome, entry.reason]),
        [["kept", "unmerged_commits"]],
      );
    }),
  ),
);

it.effect("keeps a worktree another unarchived thread is bound to", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const shared = yield* f.seat("shared");
      const alone = yield* f.seat("alone");
      f.setOtherBoundPaths([
        { threadId: ThreadId.make("thread:crew-worktrees:other"), worktreePath: shared.worktree },
      ]);
      const result = yield* cleanup(f, [shared, alone]);
      assert.deepStrictEqual(
        result.map((entry) => [entry.outcome, entry.reason]),
        [
          ["kept", "shared"],
          ["removed", null],
        ],
      );
      assert.isTrue(yield* f.fs.exists(shared.worktree));
    }),
  ),
);

it.effect("keeps a worktree a seat was unarchived into after the archive committed", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const archived = yield* f.seat("archived");
      const returned = yield* f.seat("returned", { archived: false });
      f.bound.set(returned.threadId, archived.worktree);
      const result = yield* cleanup(f, [archived, returned]);
      assert.deepStrictEqual(
        result.map((entry) => [entry.outcome, entry.reason]),
        [["kept", "shared"]],
      );
      assert.isTrue(yield* f.fs.exists(archived.worktree));
    }),
  ),
);

it.effect("keeps a worktree that is a project's root, or holds one", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const opened = yield* f.seat("opened");
      const holder = yield* f.seat("holder");
      const free = yield* f.seat("free");
      f.setProjectRoots([opened.worktree, f.path.join(holder.worktree, "packages", "app")]);
      const result = yield* cleanup(f, [opened, holder, free]);
      assert.deepStrictEqual(
        result.map((entry) => [entry.outcome, entry.reason]),
        [
          ["kept", "shared"],
          ["kept", "shared"],
          ["removed", null],
        ],
      );
      assert.isTrue(yield* f.fs.exists(opened.worktree));
      assert.isTrue(yield* f.fs.exists(holder.worktree));
      assert.isFalse(yield* f.fs.exists(free.worktree));
    }),
  ),
);

it.effect("keeps a worktree a terminal is open in, but not one that has exited", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const bound = yield* f.seat("bound-terminal");
      const nested = yield* f.seat("nested-terminal");
      const exited = yield* f.seat("exited-terminal");
      const elsewhere = yield* f.seat("elsewhere-terminal");
      f.setTerminals([
        { cwd: f.root, worktreePath: bound.worktree, status: "running" },
        { cwd: f.path.join(nested.worktree, "packages"), worktreePath: null, status: "starting" },
        { cwd: exited.worktree, worktreePath: exited.worktree, status: "exited" },
        { cwd: f.root, worktreePath: null, status: "running" },
      ]);
      const result = yield* cleanup(f, [bound, nested, exited, elsewhere]);
      assert.deepStrictEqual(
        result.map((entry) => [entry.outcome, entry.reason]),
        [
          ["kept", "in_use"],
          ["kept", "in_use"],
          ["removed", null],
          ["removed", null],
        ],
      );
    }),
  ),
);

it.effect(
  "closes a seat's session when the Crew archives, so its clean, merged worktree goes",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const working = yield* f.seat("working");
        const idle = yield* f.seat("idle-seat");
        yield* f.attachSession(working.worktree, [working.threadId]);
        // Read before the archive commits, which is what removes the binding naming it.
        assert.deepStrictEqual(yield* f.service.liveSessions([working, idle]), [
          { threadId: working.threadId, providerSessionId: ProviderSessionId.make("session:one") },
        ]);
        const sessions = yield* f.service.liveSessions([working, idle]);
        yield* f.detachBinding(working.threadId);
        yield* f.service.closeSessions(sessions);
        assert.deepStrictEqual(f.sessionCalls, [
          `detach:session:one:${working.threadId}`,
          "close:session:one",
        ]);
        assert.deepStrictEqual(
          (yield* cleanup(f, [working])).map((entry) => [entry.outcome, entry.reason]),
          [["removed", null]],
        );
        assert.isFalse(yield* f.fs.exists(working.worktree));
      }),
    ),
);

it.effect("lets a seat's session go but leaves one another thread is attached to open", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const archived = yield* f.seat("archived-seat");
      const other = ThreadId.make("thread:crew-worktrees:other-thread");
      yield* f.attachSession(archived.worktree, [archived.threadId, other]);
      const sessions = yield* f.service.liveSessions([archived]);
      yield* f.detachBinding(archived.threadId);
      yield* f.service.closeSessions(sessions);
      assert.deepStrictEqual(f.sessionCalls, [`detach:session:one:${archived.threadId}`]);
      assert.deepStrictEqual(
        (yield* cleanup(f, [archived])).map((entry) => [entry.outcome, entry.reason]),
        [["kept", "in_use"]],
      );

      // Codex shares one session: the other seat's binding went with its archive too, but it is
      // mid-turn, so the session stays open until its interrupt ends the run.
      f.sessionCalls.length = 0;
      const running = yield* f.seat("running-seat");
      f.working(running.threadId);
      yield* f.attachSession(archived.worktree, [archived.threadId, running.threadId]);
      const shared = yield* f.service.liveSessions([archived, running]);
      yield* f.detachBinding(archived.threadId);
      yield* f.detachBinding(running.threadId);
      yield* f.service.closeSessions(shared);
      // The mid-turn seat's own session is neither detached nor closed here.
      assert.deepStrictEqual(f.sessionCalls, [`detach:session:one:${archived.threadId}`]);
    }),
  ),
);

it.effect("a session that will not close keeps the worktree as in use and fails nothing", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const stuck = yield* f.seat("stuck");
      yield* f.attachSession(stuck.worktree, [stuck.threadId]);
      f.failClose();
      const sessions = yield* f.service.liveSessions([stuck]);
      yield* f.detachBinding(stuck.threadId);
      yield* f.service.closeSessions(sessions);
      assert.include(f.sessionCalls, "close:session:one");
      assert.deepStrictEqual(
        (yield* cleanup(f, [stuck])).map((entry) => [entry.outcome, entry.reason]),
        [["kept", "in_use"]],
      );
      assert.isTrue(yield* f.fs.exists(stuck.worktree));
    }),
  ),
);

it.effect("keeps a worktree a live provider session is open in, or in a folder of it", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const busy = yield* f.seat("busy");
      const nested = yield* f.seat("nested");
      const idle = yield* f.seat("idle");
      yield* f.setSession(busy.worktree);
      assert.deepStrictEqual(
        (yield* cleanup(f, [busy])).map((entry) => [entry.outcome, entry.reason]),
        [["kept", "in_use"]],
      );
      yield* f.fs.makeDirectory(f.path.join(nested.worktree, "packages"));
      yield* f.setSession(f.path.join(nested.worktree, "packages"));
      assert.deepStrictEqual(
        (yield* cleanup(f, [nested])).map((entry) => [entry.outcome, entry.reason]),
        [["kept", "in_use"]],
      );
      // A stored session whose runtime was released holds nothing.
      yield* f.setSession(idle.worktree, false);
      assert.deepStrictEqual(
        (yield* cleanup(f, [idle])).map((entry) => [entry.outcome, entry.reason]),
        [["removed", null]],
      );
      assert.isTrue(yield* f.fs.exists(busy.worktree));
    }),
  ),
);

it.effect("never removes a worktree from before the record existed", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const old = yield* f.seat("old", { record: false });
      assert.deepStrictEqual(yield* cleanup(f, [old]), []);
      assert.isTrue(yield* f.fs.exists(old.worktree));
    }),
  ),
);

it.effect("reports a removal git refuses, and leaves the worktree as it was", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const locked = yield* f.seat("locked");
      yield* f.run(f.repo, ["worktree", "lock", locked.worktree]);
      const result = yield* cleanup(f, [locked]);
      assert.deepStrictEqual(result, [
        { path: locked.worktree, branch: locked.branch, outcome: "failed", reason: "failed" },
      ]);
      assert.isTrue(yield* f.fs.exists(locked.worktree));
    }),
  ),
);

it.effect("keeps a worktree it could not check as unverified", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const unreachable = yield* f.seat("unreachable");
      const ahead = yield* f.seat("ahead");
      yield* f.fs.writeFileString(f.path.join(ahead.worktree, "tracked.txt"), "committed\n");
      yield* f.run(ahead.worktree, ["commit", "-am", "work"]);
      // The default branch cannot be fetched.
      yield* f.run(f.repo, ["remote", "set-url", "origin", f.path.join(f.root, "gone.git")]);
      assert.deepStrictEqual(
        (yield* cleanup(f, [unreachable])).map((entry) => [entry.outcome, entry.reason]),
        [["kept", "unverified"]],
      );
      // The host cannot say whether the pull request merged.
      yield* f.run(f.repo, ["remote", "set-url", "origin", f.origin]);
      f.failPullRequest();
      assert.deepStrictEqual(
        (yield* cleanup(f, [ahead])).map((entry) => [entry.outcome, entry.reason]),
        [["kept", "unverified"]],
      );
      assert.isTrue(yield* f.fs.exists(unreachable.worktree));
    }),
  ),
);

it.effect("leaves a seat whose thread is not archived alone", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const live = yield* f.seat("live", { archived: false });
      assert.deepStrictEqual(yield* cleanup(f, [live]), []);
      assert.isTrue(yield* f.fs.exists(live.worktree));
    }),
  ),
);

it.effect("estimates what the archive would do without changing anything", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const clean = yield* f.seat("clean", { archived: false });
      const dirty = yield* f.seat("dirty", { archived: false });
      yield* f.fs.writeFileString(f.path.join(dirty.worktree, "tracked.txt"), "edited\n");
      // Both seats are bound to their own worktree and are the Crew's own, so neither is shared.
      const estimate = yield* f.service.estimate({
        crews: [{ crewInstanceId: "crew:one", seats: [clean, dirty] }],
      });
      assert.deepStrictEqual(
        estimate.map((entry) => [entry.seat, entry.verdict, entry.reason, entry.crewInstanceId]),
        [
          ["clean", "remove", null, "crew:one"],
          ["dirty", "keep", "uncommitted_changes", "crew:one"],
        ],
      );
      assert.isTrue(yield* f.fs.exists(clean.worktree));
      assert.deepStrictEqual(f.invalidated, []);
    }),
  ),
);

it.effect("estimates the same keeps the removal would make for a project root or a terminal", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const opened = yield* f.seat("opened", { archived: false });
      const typing = yield* f.seat("typing", { archived: false });
      f.setProjectRoots([opened.worktree]);
      f.setTerminals([{ cwd: typing.worktree, worktreePath: null, status: "running" }]);
      const estimate = yield* f.service.estimate({
        crews: [{ crewInstanceId: "crew:one", seats: [opened, typing] }],
      });
      assert.deepStrictEqual(
        estimate.map((entry) => [entry.seat, entry.verdict, entry.reason]),
        [
          ["opened", "keep", "shared"],
          ["typing", "keep", "in_use"],
        ],
      );
    }),
  ),
);

it.effect("records only the first worktree path of a seat on a new worktree", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const first = yield* f.seat("first");
      const sharedSeat = yield* f.seat("shared-seat", {
        record: false,
        workspace: '{"type":"shared"}',
      });
      const existingSeat = yield* f.seat("existing-seat", {
        record: false,
        workspace: '{"type":"existing_worktree","worktreePath":"/somewhere"}',
      });
      const unrelated = ThreadId.make("thread:crew-worktrees:not-a-seat");
      f.threads.set(unrelated, { archivedAt: null, branch: "main", title: "Not a seat" });
      assert.isFalse(
        yield* f.service.handleStoredEvent(f.metadataUpdated(sharedSeat.threadId, "main", f.repo)),
      );
      assert.isFalse(
        yield* f.service.handleStoredEvent(
          f.metadataUpdated(existingSeat.threadId, "x", "/somewhere"),
        ),
      );
      assert.isFalse(
        yield* f.service.handleStoredEvent(f.metadataUpdated(unrelated, "main", f.repo)),
      );
      // A rename or a re-pointing later does not move the record off the checkout J5 created.
      assert.isFalse(
        yield* f.service.handleStoredEvent(
          f.metadataUpdated(first.threadId, "renamed", "/elsewhere"),
        ),
      );
      assert.deepStrictEqual(
        (yield* f.sql<{ readonly thread_id: string; readonly path: string }>`
          SELECT thread_id, path FROM j5_crew_worktree
        `).map((row) => [row.thread_id, row.path]),
        [[first.threadId, first.worktree]],
      );
    }),
  ),
);

it.effect("does not record a worktree a handoff or a metadata update bound to a waiting seat", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const waiting = yield* f.seat("waiting", { record: false });
      const existing = f.path.join(f.worktreesDir, "repo", "someone-elses");
      // Before its first assignment the seat is pointed at a worktree that already existed.
      assert.isFalse(
        yield* f.service.handleStoredEvent(
          f.metadataUpdated(
            waiting.threadId,
            "someone-elses",
            existing,
            CommandId.make("command:handoff:waiting"),
          ),
        ),
      );
      assert.isFalse(
        yield* f.service.handleStoredEvent(
          f.metadataUpdated(waiting.threadId, null, existing, null),
        ),
      );
      assert.lengthOf(yield* f.sql`SELECT * FROM j5_crew_worktree`, 0);
      // The preparation's own update, arriving afterwards, is still recorded.
      assert.isTrue(
        yield* f.service.handleStoredEvent(
          f.metadataUpdated(waiting.threadId, waiting.branch, waiting.worktree),
        ),
      );
      assert.deepStrictEqual(
        (yield* f.sql<{ readonly path: string }>`SELECT path FROM j5_crew_worktree`).map(
          (row) => row.path,
        ),
        [waiting.worktree],
      );
    }),
  ),
);

it.effect(
  "lets the thread's next turn recreate a worktree archiving removed, from its kept branch",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const returning = yield* f.seat("returning");
        const [removed] = yield* cleanup(f, [returning]);
        assert.equal(removed?.outcome, "removed");
        assert.isFalse(yield* f.fs.exists(returning.worktree));

        // Unarchived or forked, the thread still names the same branch and path; its next turn
        // starts through upstream's own repair, which J5 does not touch. The turn stops right
        // after the repair, as upstream's own test for it does.
        const runId = RunId.make("run:crew-worktrees:returning");
        const rootNodeId = NodeId.make("node:crew-worktrees:returning");
        const attemptId = RunAttemptId.make("attempt:crew-worktrees:returning");
        const providerThreadId = ProviderThreadId.make("provider-thread:crew-worktrees:returning");
        const messageId = MessageId.make("message:crew-worktrees:returning");
        const scopeId = CheckpointScopeId.make("scope:crew-worktrees:returning");
        const projection = {
          thread: {
            id: returning.threadId,
            projectId,
            branch: returning.branch,
            worktreePath: returning.worktree,
          },
          runs: [
            {
              id: runId,
              status: "starting",
              rootNodeId,
              activeAttemptId: attemptId,
              providerThreadId,
              userMessageId: messageId,
              ordinal: 2,
            },
          ],
          nodes: [{ id: rootNodeId, checkpointScopeId: scopeId }],
          attempts: [{ id: attemptId }],
          providerThreads: [
            {
              id: providerThreadId,
              providerSessionId: ProviderSessionId.make("session:crew-worktrees:returning"),
            },
          ],
          messages: [{ id: messageId, text: "Continue", attachments: [], role: "user" }],
          checkpointScopes: [{ id: scopeId }],
          contextHandoffs: [],
          contextTransfers: [],
          turnItems: [],
        } as unknown as OrchestrationV2ThreadProjection;
        const startLayer = ProviderTurnStart.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.mock(ContextHandoffService.ContextHandoffServiceV2)({}),
              Layer.mock(EventSink.EventSinkV2)({}),
              IdAllocator.layer,
              Layer.succeed(Path.Path, f.path),
              Layer.succeed(FileSystem.FileSystem, f.fs),
              Layer.mock(GitWorkflowService)({
                pruneWorktrees: (input) => f.git.pruneWorktrees(input),
                listLocalBranchNames: (cwd) => f.git.listLocalBranchNames(cwd),
                createWorktree: (input) => f.git.createWorktree(input),
              }),
              Layer.mock(ProjectService)({
                getById: () => Effect.succeedSome({ workspaceRoot: f.repo } as never),
              }),
              Layer.mock(ProjectionStoreV2)({
                getThreadRecords: () => Effect.succeed(projection),
                getTurnStartContext: () =>
                  Effect.succeed({ ...projection, hasConversation: true } as never),
                getRuntimeRecoveryProjection: () =>
                  Effect.fail(
                    new ProjectionStoreReadError({
                      threadId: returning.threadId,
                      cause: "stop after the repair",
                    }),
                  ),
              }),
              Layer.mock(ServerConfig.ServerConfig)({
                worktreesDir: f.worktreesDir,
              } as ServerConfig.ServerConfig["Service"]),
              ServerSettings.layerTest(),
              Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({}),
              Layer.mock(ProviderAuthService.ProviderAuthService)({
                tryHandlePromptCommand: () => Effect.succeed(false),
              }),
              Layer.mock(RunExecutionService.RunExecutionServiceV2)({}),
              Layer.mock(RuntimePolicy.RuntimePolicyV2)({}),
              Layer.mock(TurnItemPositionStore.TurnItemPositionStoreV2)({}),
              Layer.mock(ProjectSetupScriptRunner)({
                runForThread: () => Effect.succeed({ status: "no-script" }),
              }),
              Layer.mock(ThreadWorktreeRestore)({ takeRecreated: () => Effect.undefined }),
              layerNoTaskFolders,
            ),
          ),
        );
        const stopped = yield* Effect.gen(function* () {
          const starter = yield* ProviderTurnStart.ProviderTurnStartServiceV2;
          return yield* starter.start({ threadId: returning.threadId, runId }).pipe(Effect.flip);
        }).pipe(Effect.provide(startLayer));
        assert.equal(stopped._tag, "ProviderTurnStartError");
        assert.isTrue(yield* f.fs.exists(returning.worktree));
        assert.equal(
          (yield* f.run(returning.worktree, ["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim(),
          returning.branch,
        );
      }),
    ),
);

const crew = {
  crewInstanceId: "crew:one",
  archivedAt: "2026-10-27T13:00:00.000Z",
  crewName: "Crew One",
  projectId: projectId,
  captainThreadId: ThreadId.make("thread:crew-worktrees:captain"),
};

type Fixture = Effect.Success<typeof fixture>;

/** An archive that keeps two worktrees for unfinished work: two uncommitted files, one commit. */
const archiveKeepingTwo = Effect.fn("test.archiveKeepingTwo")(function* (f: Fixture) {
  const edited = yield* f.seat("edited");
  const ahead = yield* f.seat("ahead");
  yield* f.fs.writeFileString(f.path.join(edited.worktree, "tracked.txt"), "edited\n");
  yield* f.fs.writeFileString(f.path.join(edited.worktree, "new.txt"), "new\n");
  yield* f.fs.writeFileString(f.path.join(ahead.worktree, "tracked.txt"), "committed\n");
  yield* f.run(ahead.worktree, ["commit", "-am", "work"]);
  yield* f.service.cleanup({ seats: [edited, ahead], crew });
  const [item] = yield* f.service.listCleanups("open");
  return { edited, ahead, item: item! };
});

it.effect("files one approval for every worktree kept for unfinished work, and no other", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const edited = yield* f.seat("edited");
      const ahead = yield* f.seat("ahead");
      const merged = yield* f.seat("merged");
      const shared = yield* f.seat("shared");
      yield* f.fs.writeFileString(f.path.join(edited.worktree, "tracked.txt"), "edited\n");
      yield* f.fs.writeFileString(f.path.join(edited.worktree, "new.txt"), "new\n");
      yield* f.fs.writeFileString(f.path.join(ahead.worktree, "tracked.txt"), "committed\n");
      yield* f.run(ahead.worktree, ["commit", "-am", "work"]);
      f.setPullRequest({
        state: "open",
        url: "https://example.test/pull/7",
        headRef: ahead.branch,
        baseRef: "main",
      });
      f.setOtherBoundPaths([
        { threadId: ThreadId.make("thread:crew-worktrees:other"), worktreePath: shared.worktree },
      ]);
      const seats = [edited, ahead, merged, shared];
      yield* f.service.cleanup({ seats, crew });

      const open = yield* f.service.listCleanups("open");
      assert.lengthOf(open, 1);
      assert.deepInclude(open[0]!, {
        crewInstanceId: "crew:one",
        crewName: "Crew One",
        status: "open",
        decidedAt: null,
      });
      assert.deepStrictEqual(
        open[0]!.entries.map((entry) => [
          entry.threadId,
          entry.threadTitle,
          entry.branch,
          entry.uncommittedFiles,
          entry.commitsAhead,
          entry.pullRequestUrl,
          entry.outcome,
        ]),
        [
          [
            edited.threadId,
            "Thread edited",
            edited.branch,
            2,
            0,
            "https://example.test/pull/7",
            null,
          ],
          [ahead.threadId, "Thread ahead", ahead.branch, 0, 1, "https://example.test/pull/7", null],
        ],
      );
      // What the recheck compares against stays on the server.
      assert.notProperty(open[0]!.entries[0]!, "headSha");
      assert.deepStrictEqual(f.notified, [["inbox"]]);

      // The archive asked for again while the item is open files nothing more.
      yield* f.service.cleanup({ seats, crew });
      assert.lengthOf(yield* f.service.listCleanups("open"), 1);
      assert.deepStrictEqual(f.notified, [["inbox"]]);
    }),
  ),
);

it.effect(
  "removes every worktree of the item when asked to, keeps their branches, and records it",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* fixture;
        const { edited, ahead, item } = yield* archiveKeepingTwo(f);
        const decided = yield* f.service.answerCleanup({
          itemId: item.id,
          removePaths: [edited.worktree, ahead.worktree],
        });
        assert.strictEqual(decided.status, "decided");
        assert.deepStrictEqual(
          decided.entries.map((entry) => [entry.outcome, entry.reason, entry.detail]),
          [
            ["removed", null, null],
            ["removed", null, null],
          ],
        );
        assert.isFalse(yield* f.fs.exists(edited.worktree));
        assert.isFalse(yield* f.fs.exists(ahead.worktree));
        // The commit survives on the branch; the uncommitted files are what removal discards.
        yield* f.run(f.repo, ["rev-parse", "--verify", `refs/heads/${ahead.branch}`]);
        assert.lengthOf(yield* f.service.listCleanups("open"), 0);
        const [listed] = yield* f.service.listCleanups("decided");
        assert.deepStrictEqual(listed, decided);
        assert.deepStrictEqual(f.notified, [["inbox"], ["inbox"]]);
      }),
    ),
);

it.effect("removes only the worktrees picked and keeps the rest", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const { edited, ahead, item } = yield* archiveKeepingTwo(f);
      const decided = yield* f.service.answerCleanup({
        itemId: item.id,
        removePaths: [ahead.worktree],
      });
      assert.deepStrictEqual(
        decided.entries.map((entry) => [entry.path, entry.outcome]),
        [
          [edited.worktree, "kept"],
          [ahead.worktree, "removed"],
        ],
      );
      assert.isTrue(yield* f.fs.exists(edited.worktree));
      assert.isFalse(yield* f.fs.exists(ahead.worktree));
    }),
  ),
);

it.effect("keeping all clears the item and changes nothing", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const { edited, ahead, item } = yield* archiveKeepingTwo(f);
      const decided = yield* f.service.answerCleanup({ itemId: item.id, removePaths: [] });
      assert.deepStrictEqual(
        decided.entries.map((entry) => entry.outcome),
        ["kept", "kept"],
      );
      assert.isTrue(yield* f.fs.exists(edited.worktree));
      assert.isTrue(yield* f.fs.exists(ahead.worktree));
      assert.lengthOf(yield* f.service.listCleanups("open"), 0);
    }),
  ),
);

it.effect("an archive that runs again after keeping all files nothing more", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const { edited, ahead, item } = yield* archiveKeepingTwo(f);
      yield* f.service.answerCleanup({ itemId: item.id, removePaths: [] });

      yield* f.service.cleanup({ seats: [edited, ahead], crew });
      assert.lengthOf(yield* f.service.listCleanups("open"), 0);
      assert.lengthOf(yield* f.service.listCleanups("decided"), 1);
    }),
  ),
);

it.effect("skips a worktree whose files were already changed when they change again", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const { edited, item } = yield* archiveKeepingTwo(f);
      // Same files, same status codes: only what is in them differs from what was filed.
      yield* f.fs.writeFileString(f.path.join(edited.worktree, "tracked.txt"), "edited again\n");
      yield* f.fs.writeFileString(f.path.join(edited.worktree, "new.txt"), "new again\n");

      const decided = yield* f.service.answerCleanup({
        itemId: item.id,
        removePaths: [edited.worktree],
      });
      assert.deepStrictEqual(
        decided.entries.map((entry) => [entry.outcome, entry.reason]),
        [
          ["skipped", "changed"],
          ["kept", null],
        ],
      );
      assert.strictEqual(
        yield* f.fs.readFileString(f.path.join(edited.worktree, "tracked.txt")),
        "edited again\n",
      );
    }),
  ),
);

it.effect("skips a worktree whose staged content changed under identical working files", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const staged = yield* f.seat("staged");
      const file = f.path.join(staged.worktree, "tracked.txt");
      // The file reads MM both times, with the same working copy; only the staged blob differs.
      const stage = Effect.fn("test.stage")(function* (content: string) {
        yield* f.fs.writeFileString(file, content);
        yield* f.run(staged.worktree, ["add", "tracked.txt"]);
        yield* f.fs.writeFileString(file, "working\n");
      });
      yield* stage("staged first\n");
      yield* f.service.cleanup({ seats: [staged], crew });
      const [item] = yield* f.service.listCleanups("open");

      yield* stage("staged NEW\n");
      const decided = yield* f.service.answerCleanup({
        itemId: item!.id,
        removePaths: [staged.worktree],
      });
      assert.deepStrictEqual(
        decided.entries.map((entry) => [entry.outcome, entry.reason]),
        [["skipped", "changed"]],
      );
      assert.isTrue(yield* f.fs.exists(staged.worktree));
    }),
  ),
);

it.effect("files nothing for commits its branch does not hold, and never removes them", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const strayed = yield* f.seat("strayed");
      const tracked = f.path.join(strayed.worktree, "tracked.txt");
      yield* f.run(strayed.worktree, ["checkout", "--detach"]);
      yield* f.fs.writeFileString(tracked, "detached work\n");
      yield* f.run(strayed.worktree, ["commit", "-am", "work"]);
      const results = yield* f.service.cleanup({ seats: [strayed], crew });
      assert.deepStrictEqual(
        results.map((result) => [result.outcome, result.reason]),
        [["kept", "unverified"]],
      );
      assert.lengthOf(yield* f.service.listCleanups("open"), 0);
      assert.isTrue(yield* f.fs.exists(strayed.worktree));

      // The same after an item was filed: the branch moved off the commit the item measured.
      const moved = yield* f.seat("moved");
      yield* f.fs.writeFileString(f.path.join(moved.worktree, "tracked.txt"), "committed\n");
      yield* f.run(moved.worktree, ["commit", "-am", "work"]);
      yield* f.service.cleanup({ seats: [moved], crew });
      const [item] = yield* f.service.listCleanups("open");
      yield* f.run(moved.worktree, ["checkout", "--detach"]);
      yield* f.run(f.repo, ["update-ref", `refs/heads/${moved.branch}`, "main"]);
      const decided = yield* f.service.answerCleanup({
        itemId: item!.id,
        removePaths: [moved.worktree],
      });
      assert.deepStrictEqual(
        decided.entries.map((entry) => [entry.outcome, entry.reason]),
        [["skipped", "unverified"]],
      );
      assert.isTrue(yield* f.fs.exists(moved.worktree));
    }),
  ),
);

it.effect("a Crew archived again after it came back files its own approval", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const first = yield* f.seat("first");
      yield* f.fs.writeFileString(f.path.join(first.worktree, "new.txt"), "new\n");
      yield* f.service.cleanup({ seats: [first], crew });
      assert.lengthOf(yield* f.service.listCleanups("open"), 1);

      // The Captain came back: the open item has nothing left to decide, and shows nowhere.
      f.notified.length = 0;
      yield* f.service.withdrawCleanup(crew.crewInstanceId);
      assert.lengthOf(yield* f.service.listCleanups("open"), 0);
      assert.lengthOf(yield* f.service.listCleanups("decided"), 0);
      assert.deepStrictEqual(f.notified, [["inbox"]]);

      const second = yield* f.seat("second");
      yield* f.fs.writeFileString(f.path.join(second.worktree, "new.txt"), "new\n");
      const again = { ...crew, archivedAt: "2026-10-28T13:00:00.000Z" };
      yield* f.service.cleanup({ seats: [first, second], crew: again });
      const [item] = yield* f.service.listCleanups("open");
      assert.deepStrictEqual(
        item!.entries.map((entry) => entry.threadId),
        [first.threadId, second.threadId],
      );

      // The same archive run again files nothing more, and withdrawing leaves an answered item.
      yield* f.service.cleanup({ seats: [first, second], crew: again });
      assert.lengthOf(yield* f.service.listCleanups("open"), 1);
      yield* f.service.answerCleanup({ itemId: item!.id, removePaths: [] });
      yield* f.service.withdrawCleanup(crew.crewInstanceId);
      assert.lengthOf(yield* f.service.listCleanups("decided"), 1);
    }),
  ),
);

it.effect("skips a worktree with a nested repository, which cannot be compared by content", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const nested = yield* f.seat("nested");
      const inner = f.path.join(nested.worktree, "inner");
      yield* f.fs.makeDirectory(inner);
      yield* f.run(inner, ["init"]);
      yield* f.fs.writeFileString(f.path.join(inner, "file.txt"), "x\n");
      yield* f.service.cleanup({ seats: [nested], crew });
      const [item] = yield* f.service.listCleanups("open");

      const decided = yield* f.service.answerCleanup({
        itemId: item!.id,
        removePaths: [nested.worktree],
      });
      assert.deepStrictEqual(
        decided.entries.map((entry) => [entry.outcome, entry.reason]),
        [["skipped", "changed"]],
      );
      assert.isTrue(yield* f.fs.exists(nested.worktree));
    }),
  ),
);

it.effect("skips and reports a worktree that changed, is shared, is in use or came back", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const edited = yield* f.seat("edited");
      const ahead = yield* f.seat("ahead");
      const busy = yield* f.seat("busy");
      const back = yield* f.seat("back");
      const plain = yield* f.seat("plain");
      for (const seat of [edited, busy, back, plain])
        yield* f.fs.writeFileString(f.path.join(seat.worktree, "new.txt"), "new\n");
      yield* f.fs.writeFileString(f.path.join(ahead.worktree, "tracked.txt"), "committed\n");
      yield* f.run(ahead.worktree, ["commit", "-am", "work"]);
      yield* f.service.cleanup({ seats: [edited, ahead, busy, back, plain], crew });
      const [item] = yield* f.service.listCleanups("open");

      // After the item was filed: more work, a new commit, an open session, an unarchived thread.
      yield* f.fs.writeFileString(f.path.join(edited.worktree, "other.txt"), "more\n");
      yield* f.fs.writeFileString(f.path.join(ahead.worktree, "tracked.txt"), "again\n");
      yield* f.run(ahead.worktree, ["commit", "-am", "more work"]);
      yield* f.setSession(busy.worktree);
      f.threads.get(back.threadId)!.archivedAt = null;

      const decided = yield* f.service.answerCleanup({
        itemId: item!.id,
        removePaths: item!.entries.map((entry) => entry.path),
      });
      assert.deepStrictEqual(
        decided.entries.map((entry) => [entry.outcome, entry.reason]),
        [
          ["skipped", "changed"],
          ["skipped", "changed"],
          ["skipped", "in_use"],
          ["skipped", "shared"],
          ["removed", null],
        ],
      );
      for (const seat of [edited, ahead, busy, back])
        assert.isTrue(yield* f.fs.exists(seat.worktree));
      assert.isFalse(yield* f.fs.exists(plain.worktree));
    }),
  ),
);

it.effect("refuses a second answer, and a path the item does not list", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const { ahead, item } = yield* archiveKeepingTwo(f);
      const stray = yield* f.service
        .answerCleanup({ itemId: item.id, removePaths: ["/not/listed"] })
        .pipe(Effect.flip);
      assert.strictEqual(stray._tag, "CrewWorktreeCleanupPathError");
      assert.lengthOf(yield* f.service.listCleanups("open"), 1);

      yield* f.service.answerCleanup({ itemId: item.id, removePaths: [] });
      const second = yield* f.service
        .answerCleanup({ itemId: item.id, removePaths: [ahead.worktree] })
        .pipe(Effect.flip);
      assert.strictEqual(second._tag, "CrewWorktreeCleanupAnsweredError");
      assert.strictEqual(second.message, "This worktree cleanup was already answered.");
      assert.isTrue(yield* f.fs.exists(ahead.worktree));
    }),
  ),
);

it.effect("reports a removal git refuses and still removes the others", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const { edited, ahead, item } = yield* archiveKeepingTwo(f);
      yield* f.run(f.repo, ["worktree", "lock", edited.worktree]);
      const decided = yield* f.service.answerCleanup({
        itemId: item.id,
        removePaths: [edited.worktree, ahead.worktree],
      });
      const [first, second] = decided.entries;
      assert.strictEqual(first!.outcome, "failed");
      assert.isString(first!.detail);
      assert.isAbove(first!.detail!.length, 0);
      assert.strictEqual(second!.outcome, "removed");
      assert.isTrue(yield* f.fs.exists(edited.worktree));
    }),
  ),
);

it.effect("skips a worktree that was removed some other way while the item was open", () =>
  run(
    Effect.gen(function* () {
      const f = yield* fixture;
      const { edited, ahead, item } = yield* archiveKeepingTwo(f);
      yield* f.run(f.repo, ["worktree", "remove", "--force", edited.worktree]);
      const decided = yield* f.service.answerCleanup({
        itemId: item.id,
        removePaths: [edited.worktree, ahead.worktree],
      });
      assert.deepStrictEqual(
        decided.entries.map((entry) => [entry.outcome, entry.reason]),
        [
          ["skipped", "gone"],
          ["removed", null],
        ],
      );
    }),
  ),
);
