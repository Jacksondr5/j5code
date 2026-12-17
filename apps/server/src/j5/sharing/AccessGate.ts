import {
  ARTIFACT_READ_PATH,
  J5_AGENT_PERSONA_WS_METHODS,
  J5_SKILL_CATALOG_WS_METHODS,
  J5_SKILL_LINK_WS_METHODS,
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
  J5_ARTIFACT_WS_METHODS,
  ORCHESTRATION_V2_WS_METHODS,
  AuthSessionId,
  ProjectId,
  RpcScopeAuthorization,
  ThreadId,
  WS_METHODS,
  type WsRpcGroup,
  authScopeRequiredResponse,
} from "@t3tools/contracts";
import {
  J5_NOT_SHARED_MESSAGE,
  type ParticipantIdentitiesResponse,
  J5_ACCESS_WS_METHODS,
  J5_IDENTITY_WS_METHODS,
  J5_CLIENT_ACTION_WS_METHODS,
  J5_CLIENT_READ_WS_METHODS,
  J5_PEOPLE_WS_METHODS,
  J5_PLAYBOOK_WS_METHODS,
  J5_SHARED_CONVERSATION_WS_METHODS,
  type PersonLevel,
  levelReaches,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import type * as PairingGrantStore from "../../auth/PairingGrantStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { AuthSessionRepository } from "../../persistence/AuthSessions.ts";
import * as Identity from "../identity/Identity.ts";
import { layerSuspensionGate } from "../identity/SuspensionGate.ts";
import {
  Access,
  layer as accessLayer,
  renewOutdatedDevicesAtStartup,
  StaleMcpApprovalError,
} from "./Access.ts";
import { accessWriteHookLayer as sharedThreadsWriteHook } from "./SharedThreads.ts";
import { issueGuestProjectIconUrl, projectIdOfGuestIconPath } from "./GuestProjectIcons.ts";
import {
  PAIRED_AS_SOMEONE_ELSE,
  PairingIntents,
  peopleLayer as peopleRecordsLayer,
} from "./PairingIntents.ts";
import { layer as linksLayer } from "./Links.ts";
import { McpExchangeApproval } from "./McpApproval.ts";
import { nameDevOwnerAtStartup } from "./devOwnerName.ts";
import { layer as peopleLayer } from "./People.ts";
import {
  accessTokenResult,
  isNotRenewable,
  makeSessionRenewal,
  revokedSessionOf,
} from "./SessionRenewal.ts";
import {
  type MessageAsset,
  PersonAccess,
  PersonAccessStorageError,
  type SessionIdentity,
  type SessionReach,
  isWide,
} from "./PersonAccess.ts";

/**
 * What a connection narrower than the server may reach (AC13, AC21 to AC25). Both halves refuse by
 * default, so nothing upstream adds is open until listed. Levels are checked at the scope a
 * request names. A Collaborator may use files, terminals, git, previews and devices by any folder,
 * since a terminal reaches every folder anyway; a Viewer may not (AC24).
 */

type WsRpcMethod = RpcGroup.Rpcs<typeof WsRpcGroup>["_tag"];

/**
 * `thread`/`project`: the named one at the level or higher. `collaborator`: Collaborator anywhere,
 * any folder. `anyone`: reads nothing of anyone's work. `server`: a server-scope level, read only.
 * `narrowed`: the handler reduces its own answer. `messageAsset`: an asset of a thread in reach.
 * `unknownToo` also admits an unplaced device, so it can read that it reaches nothing (AC5).
 */
type AccessRpcRule = (
  | {
      readonly kind: "thread";
      readonly level: PersonLevel;
      readonly threadId: (payload: unknown) => string | undefined;
    }
  | {
      readonly kind: "project";
      readonly level: PersonLevel;
      readonly projectId: (payload: unknown) => string | undefined;
    }
  | {
      /** For the project or thread a `scope` field names, at the level given or higher. */
      readonly kind: "scope";
      readonly level: PersonLevel;
    }
  | { readonly kind: "collaborator" }
  /** The folders a project tracks, to a Collaborator on the project `projectId` names or a thread in it. */
  | { readonly kind: "projectFolders" }
  /** A worktree's repositories, to a Collaborator on a thread working at the `worktreePath` named. */
  | { readonly kind: "taskFolder" }
  | { readonly kind: "anyone" }
  /** Participants' names, each told only when the person may know that one (`participantVisible`). */
  | { readonly kind: "identities" }
  /**
   * An MCP app's resource, in a thread the person reaches: a Viewer only the one the app the
   * payload names was published with, a Collaborator any on that app's server.
   */
  | { readonly kind: "mcpAppResource" }
  /**
   * A change to a scheduled task, at Collaborator where it is bound: the task the payload's `id`
   * names, and the thread or project an upsert binds it to.
   */
  | { readonly kind: "scheduledTask" }
  | { readonly kind: "server" }
  | { readonly kind: "narrowed" }
  | {
      readonly kind: "messageAsset";
      readonly asset: (payload: unknown) => MessageAsset | undefined;
      /** The project whose favicon the request asks for, when it asks for one by id. */
      readonly projectIcon: (payload: unknown) => ProjectId | undefined;
    }
) & { readonly unknownToo?: true };

const field = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null && name in value
    ? (value as Record<string, unknown>)[name]
    : undefined;

const stringField = (name: string) => (payload: unknown) => {
  const value = field(payload, name);
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

const payloadThreadId = stringField("threadId");
const payloadProjectId = stringField("projectId");

/**
 * The asset kinds a Viewer may ask a URL for: the two that are part of a conversation and that
 * the server can tie to a thread. Every kind keyed by a path or a folder (workspace, media and
 * draft files, project favicons, GitHub media) and native app icons are not named, so they are
 * refused to a Viewer.
 */
const messageAssetOf = (payload: unknown): MessageAsset | undefined => {
  const resource = field(payload, "resource");
  const tag = field(resource, "_tag");
  const attachmentId = field(resource, "attachmentId");
  const threadId = field(resource, "threadId");
  const itemId = field(resource, "itemId");
  if (tag === "attachment" && typeof attachmentId === "string") {
    return { kind: "attachment", attachmentId };
  }
  if (tag === "tool-output-image" && typeof threadId === "string" && typeof itemId === "string") {
    return { kind: "tool-output-image", threadId: ThreadId.make(threadId), itemId };
  }
  return undefined;
};

/**
 * The project a favicon request names by id. Upstream's client keys the request by the project's
 * folder, which a Viewer's client is given as a placeholder; the id rides where upstream carries
 * the path of a favicon override.
 */
const projectIconOf = (payload: unknown): ProjectId | undefined => {
  const resource = field(payload, "resource");
  return field(resource, "_tag") === "project-favicon"
    ? projectIdOfGuestIconPath(field(resource, "path"))
    : undefined;
};

const onThread = (level: PersonLevel): AccessRpcRule => ({
  kind: "thread",
  level,
  threadId: payloadThreadId,
});
const onProject = (level: PersonLevel): AccessRpcRule => ({
  kind: "project",
  level,
  projectId: payloadProjectId,
});
const collaborator: AccessRpcRule = { kind: "collaborator" };
const anyone: AccessRpcRule = { kind: "anyone" };
const serverHome: AccessRpcRule = { kind: "server" };
const narrowed: AccessRpcRule = { kind: "narrowed" };
const narrowedForAll: AccessRpcRule = { kind: "narrowed", unknownToo: true };

/**
 * Every WebSocket request a narrowed connection may make, keyed by method so an upstream rename
 * fails to compile; absent means refused. Upstream's permission check still runs on each. Left
 * out on purpose: whole-server lists and changes (projects, archive, usage, diagnostics, PR
 * lists, peers, relay, workflows), Persona and skill writes, and `OWNER_ONLY_RPCS`.
 */
const ACCESS_RPC_RULES: Partial<Record<WsRpcMethod, AccessRpcRule>> = {
  // A connection cannot start without these; each answers in a reduced form (`GuestView`).
  [WS_METHODS.serverGetConfig]: narrowedForAll,
  [WS_METHODS.subscribeServerConfig]: narrowedForAll,
  [WS_METHODS.subscribeServerLifecycle]: narrowedForAll,
  [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: narrowedForAll,
  [WS_METHODS.serverProbe]: { ...anyone, unknownToo: true },
  // What a client reports of itself, and the policy it follows in the background.
  [WS_METHODS.serverReportClientActivity]: { ...anyone, unknownToo: true },

  // A thread and the agents beneath it (AC21). Its commands and its launch are checked command
  // by command (`CommandAdmission`).
  [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: narrowed,
  [ORCHESTRATION_V2_WS_METHODS.launchThread]: narrowed,
  [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.getThreadProjection]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.getTurnDiff]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.getFullThreadDiff]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.getTurnItem]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.getNativeChildWork]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.searchThread]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.searchThreadStream]: onThread("viewer"),
  // Cmd+K's message search, held to the threads the person reaches (`GuestView`).
  [ORCHESTRATION_V2_WS_METHODS.searchThreads]: narrowed,
  [ORCHESTRATION_V2_WS_METHODS.subscribeCommandOutput]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.getWorkflowScript]: onThread("viewer"),
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: onThread("collaborator"),
  // Force stop is Stop for an agent that ignores it (`ProviderTurnControlService`).
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: onThread("collaborator"),
  [WS_METHODS.subscribeWorktreeSetup]: onThread("viewer"),
  [WS_METHODS.worktreeSetupCancel]: onThread("collaborator"),
  [WS_METHODS.assetsPersistChatAttachments]: onThread("collaborator"),
  [WS_METHODS.secretsAnswerRequest]: onThread("collaborator"),
  [WS_METHODS.agentFeedbackAnswerRequest]: onThread("collaborator"),
  [WS_METHODS.workspaceAddTaskFolderRepository]: onThread("collaborator"),
  // The scheduled tasks bound to a thread or project the person reaches (`GuestView`), and a
  // Collaborator's changes to them there (AC20).
  [WS_METHODS.scheduledTasksSubscribe]: narrowed,
  [WS_METHODS.scheduledTasksUpsert]: { kind: "scheduledTask" },
  [WS_METHODS.scheduledTasksSetEnabled]: { kind: "scheduledTask" },
  [WS_METHODS.scheduledTasksRunNow]: { kind: "scheduledTask" },
  [WS_METHODS.scheduledTasksDelete]: { kind: "scheduledTask" },
  [WS_METHODS.scheduledTasksRotateWebhookToken]: { kind: "scheduledTask" },
  [WS_METHODS.scheduledTasksListWebhookDeliveries]: { kind: "scheduledTask" },
  [WS_METHODS.scheduledTasksGetWebhookDelivery]: { kind: "scheduledTask" },
  [WS_METHODS.providerUploadFeedback]: onThread("collaborator"),
  [WS_METHODS.mcpAppsToolInfo]: onThread("viewer"),
  [WS_METHODS.mcpAppsReadResource]: { kind: "mcpAppResource" },
  [WS_METHODS.mcpAppsCallTool]: onThread("collaborator"),
  [WS_METHODS.mcpAppsUpdateModelContext]: onThread("collaborator"),
  // Its preview tabs. A Viewer reads the list; driving a tab is writing.
  [WS_METHODS.previewList]: onThread("viewer"),
  [WS_METHODS.previewOpen]: onThread("collaborator"),
  [WS_METHODS.previewResize]: onThread("collaborator"),
  [WS_METHODS.previewAdjust]: onThread("collaborator"),
  [WS_METHODS.previewClose]: onThread("collaborator"),
  [WS_METHODS.previewReportStatus]: onThread("collaborator"),
  // Its terminals, by the thread they belong to, in any folder.
  [WS_METHODS.terminalOpen]: onThread("collaborator"),
  [WS_METHODS.terminalAttach]: onThread("collaborator"),
  [WS_METHODS.terminalObserve]: onThread("collaborator"),
  [WS_METHODS.terminalWrite]: onThread("collaborator"),
  [WS_METHODS.terminalResize]: onThread("collaborator"),
  [WS_METHODS.terminalClear]: onThread("collaborator"),
  [WS_METHODS.terminalClose]: onThread("collaborator"),
  [WS_METHODS.deviceOpen]: onThread("collaborator"),
  [WS_METHODS.deviceClose]: onThread("collaborator"),

  // Files, git and the host's devices, keyed by a folder the client names: a Collaborator's.
  [WS_METHODS.projectsListEntries]: collaborator,
  [WS_METHODS.projectsListIgnoredFiles]: collaborator,
  [WS_METHODS.projectsReadFile]: collaborator,
  [WS_METHODS.projectsSearchContents]: collaborator,
  [WS_METHODS.projectsSearchEntries]: collaborator,
  [WS_METHODS.projectsWriteFile]: collaborator,
  [WS_METHODS.shellOpenInEditor]: collaborator,
  [WS_METHODS.filesystemBrowse]: collaborator,
  [WS_METHODS.filesystemGetMetadata]: collaborator,
  // What a project tracks and what a worktree holds are read where the person writes, not by
  // any folder: the answers name other projects' folders.
  [WS_METHODS.workspaceListFolders]: { kind: "projectFolders" },
  [WS_METHODS.workspaceTaskFolder]: { kind: "taskFolder" },
  [WS_METHODS.attachmentsCreateUploadUrl]: collaborator,
  [WS_METHODS.attachmentsDelete]: collaborator,
  [WS_METHODS.subscribeVcsStatus]: collaborator,
  [WS_METHODS.vcsPull]: collaborator,
  [WS_METHODS.vcsRefreshStatus]: collaborator,
  [WS_METHODS.subscribeVcsBranch]: collaborator,
  [WS_METHODS.vcsRefreshBranch]: collaborator,
  [WS_METHODS.vcsListRefs]: collaborator,
  [WS_METHODS.vcsCreateWorktree]: collaborator,
  [WS_METHODS.vcsRemoveWorktree]: collaborator,
  [WS_METHODS.vcsCreateRef]: collaborator,
  [WS_METHODS.vcsSwitchRef]: collaborator,
  [WS_METHODS.vcsInit]: collaborator,
  [WS_METHODS.gitRunStackedAction]: collaborator,
  [WS_METHODS.gitResolvePullRequest]: collaborator,
  [WS_METHODS.gitPreparePullRequestThread]: collaborator,
  [WS_METHODS.reviewGetDiffPreview]: collaborator,
  [WS_METHODS.reviewGetDiffFileContents]: collaborator,
  [WS_METHODS.reviewGetBranchCommits]: collaborator,
  [WS_METHODS.sourceControlLookupRepository]: collaborator,
  [WS_METHODS.sourceControlPublishRepository]: collaborator,
  [WS_METHODS.subscribeTerminalMetadata]: collaborator,
  [WS_METHODS.subscribePreviewEvents]: collaborator,
  [WS_METHODS.previewClearProfile]: collaborator,
  [WS_METHODS.previewReportProfiles]: collaborator,
  [WS_METHODS.subscribeDiscoveredLocalServers]: collaborator,
  [WS_METHODS.previewStopLocalServer]: collaborator,
  [WS_METHODS.deviceConfigure]: collaborator,
  [WS_METHODS.deviceSimlockIdentity]: collaborator,
  [WS_METHODS.deviceList]: collaborator,
  [WS_METHODS.deviceTestHost]: collaborator,
  [WS_METHODS.deviceEasAccount]: collaborator,
  [WS_METHODS.deviceShutdown]: collaborator,
  [WS_METHODS.deviceDetail]: collaborator,
  [WS_METHODS.deviceAction]: collaborator,
  [WS_METHODS.subscribeDeviceState]: collaborator,
  [WS_METHODS.serverRefreshProviders]: collaborator,
  // The images and files in a reachable thread's messages; the URL it returns is signed for
  // that one asset. A project's favicon, for a project in the person's sidebar, named by its id;
  // J5 answers that one itself (`GuestProjectIcons.ts`), since upstream's answer names the
  // project's folder.
  [WS_METHODS.assetsCreateUrl]: {
    kind: "messageAsset",
    asset: messageAssetOf,
    projectIcon: projectIconOf,
  },

  // A project as a whole (AC19, AC22): renaming and removing it, its artifacts and the skills in
  // its workspace. Editing its scripts needs upstream's environment settings permission, which
  // only an Owner holds.
  [WS_METHODS.projectsMutate]: onProject("collaborator"),
  [J5_ARTIFACT_WS_METHODS.listArtifacts]: onProject("viewer"),
  [J5_ARTIFACT_WS_METHODS.subscribeArtifactChanges]: onProject("viewer"),
  [J5_ARTIFACT_WS_METHODS.deleteArtifact]: onProject("collaborator"),
  [J5_ARTIFACT_WS_METHODS.deleteAllArtifacts]: onProject("collaborator"),
  [J5_SKILL_LINK_WS_METHODS.inspect]: onProject("viewer"),
  [J5_SKILL_LINK_WS_METHODS.preview]: onProject("collaborator"),
  [J5_SKILL_LINK_WS_METHODS.create]: onProject("collaborator"),
  [J5_SKILL_LINK_WS_METHODS.deletePreview]: onProject("collaborator"),
  [J5_SKILL_LINK_WS_METHODS.delete]: onProject("collaborator"),
  // The Playbook library is the server's (AC20): anyone who writes somewhere uses it, and a
  // thread's runs are part of the thread. Every run on the server is a server-scope read.
  // Changing the library, or reading its folders, is an Owner's, so those are left out.
  [J5_PLAYBOOK_WS_METHODS.readLibrary]: collaborator,
  [J5_PLAYBOOK_WS_METHODS.exportPlaybook]: collaborator,
  [J5_PLAYBOOK_WS_METHODS.subscribeChanges]: collaborator,
  [J5_PLAYBOOK_WS_METHODS.listThreadRuns]: onThread("viewer"),
  [J5_PLAYBOOK_WS_METHODS.listRuns]: serverHome,

  // The server's own surfaces (AC23), read by someone who holds a level at server scope.
  [J5_CLIENT_READ_WS_METHODS.readFleet]: serverHome,
  [J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaCatalog]: serverHome,
  [J5_AGENT_PERSONA_WS_METHODS.readAgentPersona]: serverHome,
  [J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaUsage]: serverHome,
  [J5_SKILL_CATALOG_WS_METHODS.getSkillCatalogStatus]: serverHome,

  // A person's own inbox, and a Crew's requests where they write to its Captain: each handler
  // reads the person from the session and lists or answers only what is theirs (Inbox AC14,
  // Crews AC23).
  [J5_CLIENT_READ_WS_METHODS.listHumanInbox]: narrowed,
  [J5_CLIENT_READ_WS_METHODS.readOpenInboxCount]: narrowed,
  [J5_CLIENT_READ_WS_METHODS.listSignInsNeeded]: narrowed,
  [J5_CLIENT_ACTION_WS_METHODS.answerHumanExchange]: narrowed,
  // Their handlers check the person writes to the asking agent's thread.
  [J5_CLIENT_ACTION_WS_METHODS.allowPersonaOnce]: narrowed,
  [J5_CLIENT_ACTION_WS_METHODS.declinePersona]: narrowed,
  // Theirs check the project the refused launch was for.
  [J5_CLIENT_READ_WS_METHODS.readPersonaBlock]: narrowed,
  [J5_CLIENT_ACTION_WS_METHODS.allowPersonaBlock]: narrowed,
  [J5_CLIENT_READ_WS_METHODS.listCrewProposals]: narrowed,
  [J5_CLIENT_READ_WS_METHODS.listCrewRuntimeRequests]: narrowed,
  [J5_CLIENT_READ_WS_METHODS.listCrewMemberships]: narrowed,
  [J5_CLIENT_READ_WS_METHODS.listSpawnedChildren]: narrowed,
  [J5_CLIENT_ACTION_WS_METHODS.previewCrewProposal]: narrowed,
  [J5_CLIENT_ACTION_WS_METHODS.resolveCrewProposal]: narrowed,
  [J5_CLIENT_ACTION_WS_METHODS.respondCrewRuntimeRequest]: narrowed,
  [J5_CLIENT_ACTION_WS_METHODS.stopCrew]: narrowed,

  // Which J5 reads have moved, which says nothing of what changed; and participants' names, each
  // only for one the person may know.
  [J5_CLIENT_READ_WS_METHODS.readParticipantIdentities]: { kind: "identities" },
  [J5_CLIENT_READ_WS_METHODS.subscribeReadChanges]: anyone,

  // A connection asking what it holds, answered for its own session; the first owner naming
  // themselves; leaving what it holds (AC5, AC6, AC48).
  [J5_ACCESS_WS_METHODS.getConnectionAccess]: narrowedForAll,
  [J5_ACCESS_WS_METHODS.subscribeThreadLevel]: narrowedForAll,
  [J5_ACCESS_WS_METHODS.setFirstOwnerName]: narrowed,
  [J5_ACCESS_WS_METHODS.leave]: narrowed,
  // Renaming oneself (AC46); who reaches a thread or project, by name and level (AC26); who
  // wrote what in a thread one reads.
  [J5_PEOPLE_WS_METHODS.renameSelf]: narrowed,
  // One's own sign-in, read and added from one's own row (J5 Connect AC50).
  [J5_IDENTITY_WS_METHODS.getOwnSignIn]: narrowed,
  [J5_IDENTITY_WS_METHODS.startAddSignIn]: narrowed,
  [J5_PEOPLE_WS_METHODS.listScopePeople]: { kind: "scope", level: "viewer" },
  [J5_PEOPLE_WS_METHODS.subscribeScopePeopleChanges]: { kind: "scope", level: "viewer" },
  [J5_SHARED_CONVERSATION_WS_METHODS.listThreadAuthors]: onThread("viewer"),
  [J5_SHARED_CONVERSATION_WS_METHODS.subscribeThreadAuthorsChanges]: onThread("viewer"),
};

/**
 * `open`: the route decides for itself. `thread`: allowed when the person holds the level given
 * on the thread. `projectInBody`: allowed when the person reaches the project the request's JSON
 * body names.
 */
export type AccessHttpRule =
  | { readonly kind: "open" }
  | { readonly kind: "thread"; readonly threadId: ThreadId; readonly level: PersonLevel }
  | { readonly kind: "projectInBody" }
  | { readonly kind: "refuse" };

const THREAD_LOAD = /^\/api\/orchestration\/threads\/([^/]+)(?:\/(?:bounded|history))?$/;
const PREVIEW_STREAM_PATHS = new Set(
  ["ws", "download", "upload"].map((route) => `/api/preview-stream/${route}`),
);

const isThreadId = Schema.is(ThreadId);

// An id that is not a thread's, such as a blank one, is refused here rather than thrown from the gate.
const onThreadRoute = (threadId: string | null | undefined, level: PersonLevel): AccessHttpRule =>
  isThreadId(threadId) ? { kind: "thread", threadId, level } : { kind: "refuse" };

const decodeSegment = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};

/**
 * HTTP routes that keep a narrowed connection's permissions; `/ws` requests go through
 * `ACCESS_RPC_RULES`, and a preview tab's picture comes on its own socket, which that table never
 * sees. The sidebar snapshot route is refused so the sidebar has one filtered path, the socket feed
 * `GuestView` filters. Routes that read no permission are unaffected.
 */
export const accessHttpRule = (method: string, target: string): AccessHttpRule => {
  const { pathname, searchParams } = new URL(target, "http://environment.invalid");
  // Reading one artifact of a project (AC22): a POST that changes nothing.
  if (method === "POST" && pathname === ARTIFACT_READ_PATH) return { kind: "projectInBody" };
  // A preview tab's picture, its downloads and its file uploads, for a thread the person drives
  // (AC14). Tabs are keyed by thread, so the query's thread is the tab's. A Viewer does not watch
  // them for now (AC21).
  if (
    PREVIEW_STREAM_PATHS.has(pathname) &&
    method === (pathname.endsWith("/upload") ? "POST" : "GET")
  ) {
    return onThreadRoute(searchParams.get("threadId"), "collaborator");
  }
  if (method !== "GET") return { kind: "refuse" };
  if (pathname === "/ws") return { kind: "open" };
  const threadLoad = THREAD_LOAD.exec(pathname);
  return onThreadRoute(
    threadLoad?.[1] === undefined ? undefined : decodeSegment(threadLoad[1]),
    "viewer",
  );
};

const isServerAuthInternalError = Schema.is(EnvironmentAuth.ServerAuthInternalError);
const isServerAuthInvalidCredentialError = Schema.is(
  EnvironmentAuth.ServerAuthInvalidCredentialError,
);

/**
 * Wraps upstream's `EnvironmentAuth`, which signs in every route and upgrade and ends every
 * session. A narrowed session keeps its permissions only on routes `accessHttpRule` allows, on
 * thread routes where it holds the route's level, and on artifact reads in projects it reaches;
 * elsewhere it has none, so the route's own check refuses it. Unreadable reach means none.
 */
export const layerGatedEnvironmentAuth = Layer.effect(
  EnvironmentAuth.EnvironmentAuth,
  Effect.gen(function* () {
    const inner = yield* EnvironmentAuth.EnvironmentAuth;
    const access = yield* PersonAccess;
    const intents = yield* PairingIntents;
    const changes = yield* Access;
    const sql = yield* SqlClient.SqlClient;
    // Upstream's own session store, to read whose browser is asking. A test that stands in for
    // upstream's auth has none, and then no browser is taken for anyone's.
    const sessions = yield* Effect.serviceOption(SessionStore.SessionStore);
    const repository = yield* Effect.serviceOption(AuthSessionRepository);
    const keyBoundRenewal =
      Option.isSome(sessions) && Option.isSome(repository)
        ? makeSessionRenewal({
            sessions: sessions.value,
            repository: repository.value,
            people: access,
            sql,
          })
        : undefined;

    const refuseUnreadable = (cause: unknown) =>
      Effect.logError("J5 access gate could not read what a person reaches; refusing", {
        cause,
      }).pipe(Effect.as(false));

    const gate = Effect.fn("j5.sharing.accessGate.http")(function* <
      S extends EnvironmentAuth.AuthenticatedSession,
    >(request: HttpServerRequest.HttpServerRequest, session: S) {
      const reach = yield* access
        .sessionReach(session)
        .pipe(Effect.catch((cause) => refuseUnreadable(cause).pipe(Effect.as(null))));
      if (reach !== null && isWide(reach)) return session;
      const rule = accessHttpRule(request.method, request.url);
      if (rule.kind === "open") return session;
      if (reach === null || reach.kind !== "person" || rule.kind === "refuse") {
        return { ...session, scopes: [] };
      }
      const personId = reach.person.personId;
      const needed = rule.kind === "thread" ? rule.level : "viewer";
      // The body is read once and kept, so the route reads the same bytes this check did.
      const held =
        rule.kind === "thread"
          ? access.threadLevel(personId, rule.threadId)
          : request.json.pipe(
              Effect.map(payloadProjectId),
              Effect.orElseSucceed(() => undefined),
              Effect.flatMap((projectId) =>
                projectId === undefined
                  ? Effect.succeed(null)
                  : access.projectLevel(personId, ProjectId.make(projectId)),
              ),
            );
      const allowed = yield* held.pipe(
        Effect.map((level) => levelReaches(level, needed)),
        Effect.catch(refuseUnreadable),
      );
      return allowed ? session : { ...session, scopes: [] };
    });

    /** A key's ended sessions, earlier ones too for a retry; a newer pairing keeps its person. */
    const keySessions = (proofKeyThumbprint: string) =>
      sql<{ readonly session_id: string }>`
        SELECT session_id FROM auth_sessions
        WHERE proof_key_thumbprint = ${proofKeyThumbprint} AND revoked_at IS NOT NULL
      `.pipe(
        Effect.map((rows) => rows.map((row) => AuthSessionId.make(row.session_id))),
        Effect.mapError(
          (cause) => new PersonAccessStorageError({ operation: "read a device's sessions", cause }),
        ),
      );

    const keyOf = (sessionId: AuthSessionId) =>
      sql<{ readonly key: string | null }>`
        SELECT proof_key_thumbprint AS key FROM auth_sessions WHERE session_id = ${sessionId}
      `.pipe(
        Effect.map(([row]) => row?.key ?? null),
        Effect.mapError(
          (cause) => new PersonAccessStorageError({ operation: "read a device's key", cause }),
        ),
      );

    const unbindKeySessions = (proofKeyThumbprint: string) =>
      keySessions(proofKeyThumbprint).pipe(
        Effect.flatMap((ids) => Effect.forEach(ids, access.unbindSession, { discard: true })),
      );

    /** Ends the renewal a session ended for renewal was owed, so a revoke ends it for good. */
    const clearMarks = (
      which:
        | { readonly sessionId: AuthSessionId }
        | { readonly proofKeyThumbprint: string }
        | { readonly exceptSessionId: AuthSessionId },
    ) =>
      ("sessionId" in which
        ? sql`
            UPDATE j5_a2a_person_session SET renew_pending_since = NULL
            WHERE session_id = ${which.sessionId}
          `
        : "proofKeyThumbprint" in which
          ? sql`
              UPDATE j5_a2a_person_session SET renew_pending_since = NULL
              WHERE session_id IN (
                SELECT session_id FROM auth_sessions
                WHERE proof_key_thumbprint = ${which.proofKeyThumbprint}
              )
            `
          : sql`
              UPDATE j5_a2a_person_session SET renew_pending_since = NULL
              WHERE session_id <> ${which.exceptSessionId}
            `
      ).pipe(
        Effect.mapError(
          (cause) => new PersonAccessStorageError({ operation: "end a renewal", cause }),
        ),
      );

    const asRevocationError = (cause: PersonAccessStorageError) =>
      new EnvironmentAuth.ServerAuthSessionRevocationError({ cause });

    /**
     * J5 clears the renewal marks, upstream ends the sessions, then J5 cuts them loose from their
     * person (AC49, AC50). No shared transaction: a pairing takes upstream's Connect lock before
     * SQLite's writer, so holding the writer into a revoke that takes that lock could deadlock.
     */
    const thenUnbind = <A, E, R>(
      marks: Effect.Effect<unknown, PersonAccessStorageError>,
      revoke: Effect.Effect<A, E, R>,
      unbind: Effect.Effect<unknown, PersonAccessStorageError>,
    ) =>
      marks.pipe(
        Effect.mapError(asRevocationError),
        Effect.andThen(revoke),
        Effect.tap(() => unbind.pipe(Effect.mapError(asRevocationError))),
      );

    /**
     * A browser paired as one person opening another person's link is refused before upstream
     * runs, leaving the link unused (AC32). Otherwise the old session is cut loose (`replaced`)
     * only after upstream succeeds, so a failed link keeps the session. A failed read refuses
     * the pairing, since it might move a device between people.
     */
    const previousSession = Effect.fn("j5.sharing.accessGate.previousSession")(
      function* (credential: string, previousSessionToken: string | undefined) {
        const pair = { decision: "pair" as const, replaced: undefined };
        if (previousSessionToken === undefined || Option.isNone(sessions)) return pair;
        // A session that has expired or been revoked is no one's.
        const previous = yield* Effect.option(sessions.value.verify(previousSessionToken));
        if (Option.isNone(previous)) return pair;
        // Upstream replaces a browser's cookie session, and no other kind.
        const replaced =
          previous.value.method === "browser-session-cookie" ? previous.value.sessionId : undefined;
        const reach = yield* access.sessionReach(previous.value);
        if (reach.kind !== "person") return { decision: "pair" as const, replaced };
        const intent = yield* intents.intentOf(credential);
        return intent !== null && intent.personId !== reach.person.personId
          ? { decision: "refuse" as const, replaced: undefined }
          : { decision: "pair" as const, replaced };
      },
      Effect.catch((cause) =>
        Effect.logError("J5 access gate could not read a browser's session; refusing to pair", {
          cause,
        }).pipe(Effect.as({ decision: "refuse" as const, replaced: undefined })),
      ),
    );

    return EnvironmentAuth.EnvironmentAuth.of({
      ...inner,
      createBrowserSession: Effect.fn("EnvironmentAuth.EnvironmentAuth.createBrowserSession")(
        function (credential, requestMetadata, previousSessionToken) {
          return previousSession(credential, previousSessionToken).pipe(
            Effect.flatMap(({ decision, replaced }) =>
              decision === "refuse"
                ? // Refused before upstream is called, so the link is not used up.
                  Effect.fail(
                    new EnvironmentAuth.ServerAuthInvalidCredentialError({
                      diagnostic: PAIRED_AS_SOMEONE_ELSE,
                    }),
                  )
                : inner
                    .createBrowserSession(credential, requestMetadata, previousSessionToken)
                    .pipe(
                      Effect.tap(() =>
                        replaced === undefined
                          ? Effect.void
                          : access.unbindSession(replaced).pipe(
                              // The browser is paired; the old session is revoked upstream either
                              // way. This is logged so a binding left behind can be found.
                              Effect.catch((cause) =>
                                Effect.logError(
                                  "J5 access gate could not cut a replaced session loose",
                                  {
                                    cause,
                                  },
                                ),
                              ),
                            ),
                      ),
                    ),
            ),
          );
        },
      ),
      // A key-bound device J5 ended for renewal renews through upstream's token endpoint, which
      // has checked its token and proof; anything else gets upstream's answer as it was (case 70).
      renewAccessToken: Effect.fn("EnvironmentAuth.EnvironmentAuth.renewAccessToken")(
        function (accessToken, proofKeyThumbprint, consumeProof) {
          const upstream = inner.renewAccessToken(accessToken, proofKeyThumbprint, consumeProof);
          if (keyBoundRenewal === undefined) return upstream;
          return upstream.pipe(
            Effect.catch((error) => {
              const sessionId = revokedSessionOf(error);
              if (sessionId === undefined) return Effect.fail(error);
              // Consumed first, as upstream does: a failed consume leaves the mark unspent.
              return consumeProof.pipe(
                Effect.andThen(keyBoundRenewal.renewKeyBound(sessionId, proofKeyThumbprint)),
                Effect.flatMap(accessTokenResult),
                Effect.tapError((cause) =>
                  isNotRenewable(cause)
                    ? Effect.void
                    : Effect.logError("J5 could not renew a device-key session", { cause }),
                ),
                Effect.mapError(() => error),
              );
            }),
          );
        },
      ),
      // Upstream's `revokeMcpClientToken` ends an MCP client's session without passing here, and
      // needs nothing from it: such a session is no person's and carries no renewal mark.
      revokeSession: Effect.fn("EnvironmentAuth.EnvironmentAuth.revokeSession")(
        function (sessionId) {
          return thenUnbind(
            clearMarks({ sessionId }),
            inner.revokeSession(sessionId),
            access.unbindSession(sessionId),
          );
        },
      ),
      // `auth session revoke` from the CLI; a device-key session takes every session of its key
      // with it, a device that paired again with the same key among them (FORK.md case 79).
      revokeClient: Effect.fn("EnvironmentAuth.EnvironmentAuth.revokeClient")(function (sessionId) {
        return keyOf(sessionId).pipe(
          Effect.mapError(asRevocationError),
          Effect.flatMap((key) =>
            key === null
              ? thenUnbind(
                  clearMarks({ sessionId }),
                  inner.revokeClient(sessionId),
                  access.unbindSession(sessionId),
                )
              : thenUnbind(
                  clearMarks({ proofKeyThumbprint: key }),
                  inner.revokeClient(sessionId),
                  unbindKeySessions(key),
                ),
          ),
        );
      }),
      // Upstream ends every session on a device key; each one bound to a person goes with it.
      revokeConnectDevice: Effect.fn("EnvironmentAuth.EnvironmentAuth.revokeConnectDevice")(
        function (proofKeyThumbprint) {
          return thenUnbind(
            clearMarks({ proofKeyThumbprint }),
            inner.revokeConnectDevice(proofKeyThumbprint),
            unbindKeySessions(proofKeyThumbprint),
          );
        },
      ),
      // Settings' revoke: upstream ends the target's whole device key unless the caller shares it.
      revokeClientSession: Effect.fn("EnvironmentAuth.EnvironmentAuth.revokeClientSession")(
        function (currentSessionId, targetSessionId) {
          if (currentSessionId === targetSessionId) {
            return inner.revokeClientSession(currentSessionId, targetSessionId);
          }
          return Effect.all([keyOf(targetSessionId), keyOf(currentSessionId)]).pipe(
            Effect.mapError(asRevocationError),
            Effect.flatMap(([targetKey, currentKey]) =>
              targetKey === null || targetKey === currentKey
                ? thenUnbind(
                    clearMarks({ sessionId: targetSessionId }),
                    inner.revokeClientSession(currentSessionId, targetSessionId),
                    access.unbindSession(targetSessionId),
                  )
                : thenUnbind(
                    clearMarks({ proofKeyThumbprint: targetKey }),
                    inner.revokeClientSession(currentSessionId, targetSessionId),
                    unbindKeySessions(targetKey),
                  ),
            ),
          );
        },
      ),
      revokeOtherClientSessions: Effect.fn(
        "EnvironmentAuth.EnvironmentAuth.revokeOtherClientSessions",
      )(function (currentSessionId) {
        return thenUnbind(
          clearMarks({ exceptSessionId: currentSessionId }),
          inner.revokeOtherClientSessions(currentSessionId),
          access.unbindOtherSessions(currentSessionId),
        );
      }),
      // An MCP client is approved by an Owner; one approved before an Owner was lowered or
      // removed is refused its session, and approved again, and one issued is recorded as its
      // approver's (`Access.issueMcpClient`). Upstream issues one only from an exchange
      // `McpApproval` gave the approval to.
      issueMcpClientSession: Effect.fn("EnvironmentAuth.EnvironmentAuth.issueMcpClientSession")(
        function (input) {
          return Effect.serviceOption(McpExchangeApproval).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.fail(new StaleMcpApprovalError({})),
                onSome: (approval) =>
                  changes.issueMcpClient(approval, inner.issueMcpClientSession(input)),
              }),
            ),
            // Upstream's own refusal passes as it is: its sign-in tells the agent the code is spent.
            Effect.mapError((cause) =>
              isServerAuthInternalError(cause) || isServerAuthInvalidCredentialError(cause)
                ? cause
                : new EnvironmentAuth.ServerAuthSessionTokenIssueError({ cause }),
            ),
          );
        },
      ),
      authenticateHttpRequest: Effect.fn("EnvironmentAuth.EnvironmentAuth.authenticateHttpRequest")(
        function (request) {
          return inner
            .authenticateHttpRequest(request)
            .pipe(Effect.flatMap((s) => gate(request, s)));
        },
      ),
      authenticateWebSocketUpgrade: Effect.fn(
        "EnvironmentAuth.EnvironmentAuth.authenticateWebSocketUpgrade",
      )(function (request, use) {
        return inner
          .authenticateWebSocketUpgrade(request, use)
          .pipe(Effect.flatMap((s) => gate(request, s)));
      }),
    });
  }),
);

const gateWith =
  <IE, IR>(identity: Layer.Layer<Identity.Identity, IE, IR>) =>
  <A, E, R>(
    upstream: Layer.Layer<
      | A
      | EnvironmentAuth.EnvironmentAuth
      | PersonAccess
      | PairingIntents
      | SessionStore.SessionStore
      | PairingGrantStore.PairingGrantStore,
      E,
      R
    >,
  ) =>
    peopleLayer.pipe(
      // Sign-in through J5 Connect; it revokes through the gate.
      Layer.provideMerge(identity),
      Layer.provideMerge(linksLayer),
      Layer.provideMerge(renewOutdatedDevicesAtStartup),
      Layer.provideMerge(nameDevOwnerAtStartup),
      Layer.provideMerge(layerGatedEnvironmentAuth),
      // A suspended person's devices are refused beneath the gate, so nothing it allows reaches them.
      Layer.provideMerge(layerSuspensionGate),
      Layer.provideMerge(accessLayer.pipe(Layer.provide(sharedThreadsWriteHook))),
      Layer.provideMerge(upstream),
    );

/**
 * Upstream's auth layer with the access gate in front of it, and beside it the services that
 * manage people and what they reach, with J5 Connect's hourly confirmation. `upstream` must also
 * give `PersonAccess` and `PairingIntents`, the same layers upstream's pairing code was built over
 * (`PairingIntents.peopleLayer`), and the database.
 */
export const gateEnvironmentAuth = gateWith(
  Identity.confirmationLayer.pipe(Layer.provideMerge(Identity.layer)),
);

/** The same without the hourly confirmation, for a test that runs each pass at the hour it means. */
export const gateEnvironmentAuthUnconfirmed = gateWith(Identity.layer);

/**
 * Upstream's auth for the `j5` CLI, which builds its own rather than asking the running server:
 * ending a session from the CLI cuts it loose from its person too, so it can never renew, and the
 * CLI can record whose device a pairing link it makes is for.
 */
export const cliEnvironmentAuth = <E, R>(
  runtime: Layer.Layer<
    | EnvironmentAuth.EnvironmentAuth
    | SqlClient.SqlClient
    | SessionStore.SessionStore
    | PairingGrantStore.PairingGrantStore,
    E,
    R
  >,
) =>
  layerGatedEnvironmentAuth.pipe(
    Layer.provideMerge(accessLayer.pipe(Layer.provide(sharedThreadsWriteHook))),
    Layer.provideMerge(peopleRecordsLayer),
    Layer.provideMerge(runtime),
  );

/**
 * Upstream requests J5 keeps to Owners, a whole-server Collaborator included (register D33): a
 * linked server's threads, which its own Owners never shared with this server's people, and
 * approving a project's worktree layout commands.
 */
const OWNER_ONLY_RPCS: ReadonlySet<string> = new Set([
  WS_METHODS.peerLinksNames,
  WS_METHODS.peerLinksSubscribeThread,
  WS_METHODS.peerLinksThreadHistoryPage,
  WS_METHODS.peerLinksThreadItem,
  WS_METHODS.workspaceApproveLayoutCommands,
]);

/** Upstream pairs a device or a link through a link; what it pairs would be no person's. */
const LINK_PAIRING_RPCS: ReadonlySet<string> = new Set([
  WS_METHODS.peerLinksPairClient,
  WS_METHODS.peerLinksPairLink,
]);

const ownersOnlyError = () =>
  new EnvironmentAuthorizationError({
    message: "Only an Owner of this server does this. Ask an Owner to do it.",
    ...authScopeRequiredResponse(AuthAccessWriteScope),
  });

const linkPairingUnsupportedError = () =>
  new EnvironmentAuthorizationError({
    message:
      "J5 Code does not pair a device or a link through a link. Pair it from that server's Settings → Sharing & access.",
    ...authScopeRequiredResponse(AuthAccessWriteScope),
  });

/** A wide session's requests: upstream's check, behind the refusals no level lifts or only an Owner's does. */
const layerWideRpcAuthorization = (upstream: Layer.Layer<RpcScopeAuthorization>, owner: boolean) =>
  Layer.effect(
    RpcScopeAuthorization,
    Effect.gen(function* () {
      const inner = yield* RpcScopeAuthorization;
      return RpcScopeAuthorization.of((effect, options) =>
        LINK_PAIRING_RPCS.has(options.rpc._tag)
          ? Effect.fail(linkPairingUnsupportedError())
          : !owner && OWNER_ONLY_RPCS.has(options.rpc._tag)
            ? Effect.fail(ownersOnlyError())
            : inner(effect, options),
      );
    }),
  ).pipe(Layer.provide(upstream));

const notSharedError = () =>
  new EnvironmentAuthorizationError({
    message: J5_NOT_SHARED_MESSAGE,
    ...authScopeRequiredResponse(AuthOrchestrationReadScope),
  });

/**
 * Per-connection RPC authorization for `ws.ts`. A wide session gets upstream's layer behind
 * `layerWideRpcAuthorization`; a narrowed one must match `ACCESS_RPC_RULES` first, and a running
 * request ends if the person's reach stops meeting its rule. Wideness and Owner are read at
 * socket open; a change that would flip either renews their sessions, closing this socket.
 */
export const layerRpcAuthorization = (
  session: SessionIdentity,
  upstream: Layer.Layer<RpcScopeAuthorization>,
): Layer.Layer<RpcScopeAuthorization, never, PersonAccess> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const access = yield* PersonAccess;
      const reach = yield* access.sessionReach(session).pipe(
        Effect.catch((cause) =>
          Effect.logError("J5 access gate could not read whose a socket is; narrowing it", {
            cause,
          }).pipe(Effect.as({ kind: "unknown" } as SessionReach)),
        ),
      );
      if (isWide(reach)) {
        return layerWideRpcAuthorization(
          upstream,
          reach.kind === "service" ||
            (reach.kind === "person" && levelReaches(reach.serverLevel, "owner")),
        );
      }
      return Layer.effect(
        RpcScopeAuthorization,
        Effect.gen(function* () {
          const inner = yield* RpcScopeAuthorization;
          const refuseUnreadable = (cause: unknown) =>
            Effect.logError("J5 access gate could not read what a person reaches; refusing", {
              cause,
            }).pipe(Effect.as(false));

          /** Whether the rule still holds for this connection's person, read now. */
          const meets = (rule: AccessRpcRule, payload: unknown): Effect.Effect<boolean> => {
            if (reach.kind !== "person") return Effect.succeed(rule.unknownToo === true);
            const personId = reach.person.personId;
            switch (rule.kind) {
              case "narrowed":
              case "anyone":
              case "identities":
                return Effect.succeed(true);
              case "messageAsset":
                return Effect.succeed(true);
              case "collaborator":
                return access.listLevels(personId).pipe(
                  Effect.map((levels) =>
                    levels.some((held) => levelReaches(held.level, "collaborator")),
                  ),
                  Effect.catch(refuseUnreadable),
                );
              case "projectFolders": {
                const projectId = payloadProjectId(payload);
                if (projectId === undefined) return Effect.succeed(false);
                return access
                  .projectInFeed(personId, ProjectId.make(projectId), "collaborator")
                  .pipe(Effect.catch(refuseUnreadable));
              }
              case "taskFolder": {
                const worktreePath = stringField("worktreePath")(payload);
                if (worktreePath === undefined) return Effect.succeed(false);
                return access.worktreePathLevel(personId, worktreePath).pipe(
                  Effect.map((held) => levelReaches(held, "collaborator")),
                  Effect.catch(refuseUnreadable),
                );
              }
              case "server":
                return access.listLevels(personId).pipe(
                  Effect.map((levels) => levels.some((held) => held.scope.kind === "server")),
                  Effect.catch(refuseUnreadable),
                );
              case "thread": {
                const threadId = rule.threadId(payload);
                if (threadId === undefined) return Effect.succeed(false);
                return access.threadLevel(personId, ThreadId.make(threadId)).pipe(
                  Effect.map((held) => levelReaches(held, rule.level)),
                  Effect.catch(refuseUnreadable),
                );
              }
              case "scheduledTask": {
                const atHome = (home: {
                  readonly projectId: string;
                  readonly threadId: string | null;
                }) =>
                  (home.threadId === null
                    ? access.projectLevel(personId, ProjectId.make(home.projectId))
                    : access.threadLevel(personId, ThreadId.make(home.threadId))
                  ).pipe(Effect.map((held) => levelReaches(held, "collaborator")));
                // The task an upsert addresses: its `id`, or the one upstream's service makes of a
                // `commandId` for an idempotent create (`ScheduledTaskService.upsert`).
                const commandId = stringField("commandId")(payload);
                const taskId =
                  stringField("id")(payload) ??
                  (commandId === undefined ? undefined : `scheduled-task:${commandId}`);
                const projectId = payloadProjectId(payload);
                const threadId = field(payload, "threadId");
                return Effect.gen(function* () {
                  if (taskId !== undefined) {
                    const home = yield* access.scheduledTaskHome(taskId);
                    // A task that does not exist yet is an upsert's new task, bound below.
                    if (home !== null && !(yield* atHome(home))) return false;
                    if (home === null && projectId === undefined) return false;
                  }
                  if (projectId === undefined) return taskId !== undefined;
                  if (typeof threadId === "string") {
                    if (!(yield* atHome({ projectId, threadId }))) return false;
                    // Only a task that stays bound in the thread's project takes its level there.
                    if (
                      field(payload, "threadMode") !== "new_thread" &&
                      (yield* access.threadProject(ThreadId.make(threadId))) === projectId
                    ) {
                      return true;
                    }
                  }
                  return yield* atHome({ projectId, threadId: null });
                }).pipe(Effect.catch(refuseUnreadable));
              }
              case "mcpAppResource": {
                const threadId = payloadThreadId(payload);
                const itemId = stringField("itemId")(payload);
                const uri = stringField("uri")(payload);
                if (threadId === undefined || itemId === undefined || uri === undefined) {
                  return Effect.succeed(false);
                }
                return access.threadLevel(personId, ThreadId.make(threadId)).pipe(
                  Effect.flatMap((held) =>
                    levelReaches(held, "collaborator")
                      ? Effect.succeed(true)
                      : !levelReaches(held, "viewer")
                        ? Effect.succeed(false)
                        : access
                            .mcpAppResource(ThreadId.make(threadId), itemId)
                            .pipe(Effect.map((published) => published === uri)),
                  ),
                  Effect.catch(refuseUnreadable),
                );
              }
              case "scope": {
                const scope = field(payload, "scope");
                const kind = field(scope, "kind");
                const id = field(scope, kind === "thread" ? "threadId" : "projectId");
                if (typeof id !== "string" || (kind !== "thread" && kind !== "project")) {
                  return Effect.succeed(false);
                }
                return (
                  kind === "thread"
                    ? access.threadLevel(personId, ThreadId.make(id))
                    : access.projectLevel(personId, ProjectId.make(id))
                ).pipe(
                  Effect.map((held) => levelReaches(held, rule.level)),
                  Effect.catch(refuseUnreadable),
                );
              }
              case "project": {
                const projectId = rule.projectId(payload);
                if (projectId === undefined) return Effect.succeed(false);
                return access.projectLevel(personId, ProjectId.make(projectId)).pipe(
                  Effect.map((held) => levelReaches(held, rule.level)),
                  Effect.catch(refuseUnreadable),
                );
              }
            }
          };

          return RpcScopeAuthorization.of((effect, options) => {
            const rule = ACCESS_RPC_RULES[options.rpc._tag as WsRpcMethod];
            if (rule === undefined) return Effect.fail(notSharedError());
            if (rule.kind === "identities") {
              if (reach.kind !== "person") return Effect.fail(notSharedError());
              const personId = reach.person.personId;
              // A participant the person may not know is told as unknown, as one with no name is.
              return inner(effect, options).pipe(
                Effect.flatMap((answered) => {
                  const response = answered as unknown as ParticipantIdentitiesResponse;
                  return Effect.forEach(response.entries, (entry) =>
                    entry.identity.kind !== "known"
                      ? Effect.succeed(entry)
                      : access
                          .participantVisible(personId, {
                            participantId: entry.participantId,
                            threadId: entry.identity.threadId ?? null,
                          })
                          .pipe(
                            Effect.catch(refuseUnreadable),
                            Effect.map((visible) =>
                              visible
                                ? entry
                                : { ...entry, identity: { kind: "unknown" as const } },
                            ),
                          ),
                  ).pipe(Effect.map((entries) => ({ entries }) as unknown as typeof answered));
                }),
              );
            }
            if (rule.kind === "messageAsset") {
              if (reach.kind !== "person") return Effect.fail(notSharedError());
              const personId = reach.person.personId;
              const projectId = rule.projectIcon(options.payload);
              if (projectId !== undefined) {
                // Upstream's handler is not run: its answer would carry the project's folder.
                // J5's own answer goes through upstream's permission check in its place.
                const answer = access.projectInFeed(personId, projectId).pipe(
                  Effect.catch(refuseUnreadable),
                  Effect.flatMap((inFeed) =>
                    inFeed ? issueGuestProjectIconUrl(projectId) : Effect.succeed(null),
                  ),
                  Effect.filterOrFail(
                    (link) => link !== null,
                    () => notSharedError(),
                  ),
                );
                return inner(answer as unknown as typeof effect, options);
              }
              return access.listLevels(personId).pipe(
                Effect.flatMap((levels) => {
                  if (levels.some((held) => levelReaches(held.level, "collaborator"))) {
                    return Effect.succeed(true);
                  }
                  const asset = rule.asset(options.payload);
                  return asset === undefined
                    ? Effect.succeed(false)
                    : access
                        .messageAssetLevel(personId, asset)
                        .pipe(Effect.map((held) => levelReaches(held, "viewer")));
                }),
                Effect.catch(refuseUnreadable),
                Effect.flatMap((allowed) =>
                  allowed ? inner(effect, options) : Effect.fail(notSharedError()),
                ),
              );
            }
            return Effect.gen(function* () {
              // Subscribed before the first check, so no change between the two is missed.
              const reachChanges = yield* access.subscribeChanges;
              if (!(yield* meets(rule, options.payload))) return yield* notSharedError();
              // `effect` runs a streaming request to its end, so a feed opened while the rule held
              // would outlive it. It ends, refused as a new request would be, on the first change
              // to anyone's reach that leaves it unmet (AC12, AC49).
              const lostAccess = Stream.fromSubscription(reachChanges).pipe(
                Stream.mapEffect(() => meets(rule, options.payload)),
                Stream.filter((stillMeets) => !stillMeets),
                Stream.runHead,
                Effect.andThen(Effect.fail(notSharedError())),
              );
              return yield* Effect.raceFirst(inner(effect, options), lostAccess);
            });
          });
        }),
      ).pipe(Layer.provide(upstream));
    }),
  );
