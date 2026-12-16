import { SkillLinkError } from "@t3tools/contracts";
import { J5RpcGroup } from "@t3tools/contracts/j5";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { makeClientActionRpcHandlers } from "./a2a/clientActionRpc.ts";
import { ClientActionsService } from "./a2a/ClientActionsService.ts";
import {
  CrewSeatArchiveGuardService,
  makeCrewSeatArchiveGuard,
} from "./a2a/crewSeatArchiveGuard.ts";
import { makeClientReadRpcHandlers } from "./a2a/clientReadRpc.ts";
import { ClientReadsService } from "./a2a/ClientReadsService.ts";
import { EnvironmentLinkService } from "./a2a/EnvironmentLinkService.ts";
import { PeerAdminService } from "./a2a/PeerAdminService.ts";
import { ReadChanges } from "./a2a/ReadChanges.ts";
import { makeAgentPersonaRpcHandlers } from "./agents/agentPersonaRpc.ts";
import { ArtifactDeletion } from "./artifacts/ArtifactDeletion.ts";
import { Identity } from "./identity/Identity.ts";
import { makeIdentityRpcHandlers } from "./identity/identityRpc.ts";
import { makeArtifactRpcHandlers } from "./artifacts/artifactRpc.ts";
import type { ArtifactWorkspace } from "./artifacts/ArtifactWorkspace.ts";
import { PlaybookStore } from "./playbooks/PlaybookStore.ts";
import { makePlaybookRpcHandlers } from "./playbooks/playbookRpc.ts";
import { Access } from "./sharing/Access.ts";
import { makeAccessRpcHandlers } from "./sharing/accessRpc.ts";
import { makePeopleRpcHandlers } from "./sharing/peopleRpc.ts";
import { makeSharedConversationRpcHandlers } from "./sharing/sharedConversationRpc.ts";
import { Links } from "./sharing/Links.ts";
import { People } from "./sharing/People.ts";
import { PersonAccess, type SessionIdentity } from "./sharing/PersonAccess.ts";
import { SharedConversation } from "./sharing/SharedConversation.ts";
import { SharedThreads } from "./sharing/SharedThreads.ts";
import { makeSkillCatalogRpcHandlers } from "./skills/skillCatalogRpc.ts";
import { makeSkillLinkRpcHandlers } from "./skills/skillLinkRpc.ts";
import { errorText } from "./rpcActionError.ts";

/** Every J5 RPC method, for `ws.ts` to leave out of the group upstream's handlers are typed by. */
export const J5_WS_RPC_METHODS = [...J5RpcGroup.requests.keys()] as ReadonlyArray<
  RpcGroup.Rpcs<typeof J5RpcGroup>["_tag"]
>;

type J5ServerServices =
  | ClientActionsService
  | ClientReadsService
  | PeerAdminService
  | EnvironmentLinkService
  | ReadChanges
  | ArtifactDeletion
  | PersonAccess
  | People
  | Links
  | Access
  | Identity
  | SharedConversation
  | SharedThreads
  | PlaybookStore;
type J5WsRpcServices = J5ServerServices | CrewSeatArchiveGuardService;

/**
 * The server-lifetime J5 services the handlers and command admission call. `ws.ts` reads them once,
 * where its route is built, and hands them to every socket's handler layer.
 */
export const j5WsRpcServices = Effect.context<J5ServerServices>().pipe(
  // Only these: the whole server context laid over a socket's would shadow that socket's own.
  Effect.map(
    Context.pick(
      ClientActionsService,
      ClientReadsService,
      PeerAdminService,
      EnvironmentLinkService,
      ReadChanges,
      ArtifactDeletion,
      PersonAccess,
      People,
      Links,
      Access,
      Identity,
      SharedConversation,
      SharedThreads,
      PlaybookStore,
    ),
  ),
  Effect.flatMap((services) =>
    makeCrewSeatArchiveGuard.pipe(
      Effect.map((guard) => Context.add(services, CrewSeatArchiveGuardService, guard)),
    ),
  ),
);

/**
 * The handlers of J5's RPCs, as their own layer beside upstream's in `ws.ts`. A handler is
 * looked up by method, so the socket serves both from one group. They are built apart because
 * one handler record for upstream's RPCs and J5's together exceeds TypeScript's type
 * instantiation limit.
 */
export const layerJ5WsRpc = (
  artifactWorkspace: ArtifactWorkspace["Service"],
  services: Context.Context<J5WsRpcServices>,
  session: SessionIdentity & { readonly scopes: ReadonlyArray<string> },
) =>
  J5RpcGroup.toLayer(
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
      return J5RpcGroup.of({
        ...makeArtifactRpcHandlers({
          projects,
          artifacts: artifactWorkspace,
          deletion: yield* ArtifactDeletion,
        }),
        ...(yield* makeClientActionRpcHandlers(session)),
        ...(yield* makeClientReadRpcHandlers(session)),
        ...(yield* makeAgentPersonaRpcHandlers({
          providers: providerRegistry.getProviders,
        })),
        ...(yield* makeSkillCatalogRpcHandlers()),
        ...(yield* makeSkillLinkRpcHandlers({
          getProjectRoot: (projectId) =>
            projects.getById(projectId).pipe(
              Effect.map((project) =>
                Option.isSome(project) ? project.value.workspaceRoot : undefined,
              ),
              Effect.mapError((cause) => new SkillLinkError({ message: errorText(cause) })),
            ),
        })),
        ...(yield* makePlaybookRpcHandlers({ store: yield* PlaybookStore })),
        ...(yield* makeAccessRpcHandlers({
          people: yield* PersonAccess,
          access: yield* Access,
          session,
        })),
        ...makePeopleRpcHandlers({ people: yield* People, links: yield* Links, session }),
        ...makeIdentityRpcHandlers({
          identity: yield* Identity,
          people: yield* PersonAccess,
          session,
        }),
        ...makeSharedConversationRpcHandlers({
          conversation: yield* SharedConversation,
          people: yield* PersonAccess,
          session,
        }),
      });
    }),
  ).pipe(Layer.provide(Layer.succeedContext(services)));
