// @effect-diagnostics nodeBuiltinImport:off - the server listens on a real loopback port.
import * as NodeHttp from "node:http";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  CommandId,
  EnvironmentHttpApi,
  type ManagedPolicyDocument,
  MessageId,
  type OrchestrationV2Command,
  type ThreadId,
} from "@t3tools/contracts";
import {
  type CliPairingRequest,
  J5_CLI_PAIRING_PATH,
  type PersonLevel,
} from "@t3tools/contracts/j5";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as TestClock from "effect/testing/TestClock";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
} from "effect/http";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../../auth/http.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../../processRunner.ts";
import { AnalyticsService } from "../../telemetry/AnalyticsService.ts";
import * as Ws from "../../ws.ts";
import { ParticipantId } from "../a2a/contracts.ts";
import { humanPersonRegistryLayer } from "../a2a/HumanPersonRegistry.ts";
import { layer as readChangesLayer } from "../a2a/ReadChanges.ts";
import * as ConnectPeopleCount from "../analytics/ConnectPeopleCount.ts";
import * as Identity from "../identity/Identity.ts";
import { identityHttpRouteLayer } from "../identity/IdentityHttp.ts";
import * as FakeConnect from "../identity/test-support/fakeConnect.ts";
import { joinedAt } from "../identity/test-support/signIn.ts";
import { Access } from "../sharing/Access.ts";
import { gateEnvironmentAuthUnconfirmed } from "../sharing/AccessGate.ts";
import { CLI_SESSION_SUBJECT } from "../sharing/cliPairing.ts";
import { cliPairingHttpRouteLayer } from "../sharing/CliPairingHttp.ts";
import { linkHttpRouteLayer } from "../sharing/LinkHttp.ts";
import { mintPairingCredential } from "../sharing/Links.ts";
import { peopleLayer as peopleRecordsLayer } from "../sharing/PairingIntents.ts";
import { PersonAccess } from "../sharing/PersonAccess.ts";
import { SharedConversation } from "../sharing/SharedConversation.ts";
import { thread } from "../sharing/test-support/accessHarness.ts";
import { conversationOverServer } from "../sharing/test-support/conversationHarness.ts";
import { layerUpstreamWsServices } from "./upstreamWsServices.ts";

/**
 * One J5 server on a loopback port, reached the way a client reaches it: J5's sign-in and link
 * routes, upstream's auth routes, and the real `/ws` socket, over a fresh home. J5 Connect is the
 * in-process fake, as the server's only `HttpClient`, so nothing leaves the machine. Upstream's
 * services the socket needs and these flows never call are mocks (`upstreamWsServices.ts`).
 */

/** Upstream's auth routes alone: the group's key is its name, whatever API it is served in. */
const AuthHttpApi = HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth);

const routes = Layer.mergeAll(
  HttpApiBuilder.layer(AuthHttpApi).pipe(
    Layer.provide(AuthHttp.layer),
    Layer.provide(AuthHttp.layerAuthenticatedAuth),
  ),
  identityHttpRouteLayer,
  linkHttpRouteLayer,
  cliPairingHttpRouteLayer,
  Ws.layer,
);

/** Auth and people as the server composes them (`server.ts`), less the hourly confirmation. */
const auth = gateEnvironmentAuthUnconfirmed(
  EnvironmentAuth.layer.pipe(
    Layer.provideMerge(peopleRecordsLayer),
    // The host's own operator, whom the server records at start (`a2a/runtimeLayer.ts`).
    Layer.provideMerge(humanPersonRegistryLayer),
    Layer.provideMerge(SqlitePersistence.layerConfig),
    Layer.provideMerge(ServerEnvironment.layer),
    Layer.provideMerge(ServerSecretStore.layer),
  ),
);

export interface RecordedEvent {
  readonly event: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

/** The usage events the server recorded, in order, for a test to read. */
class RecordedEvents extends Context.Service<RecordedEvents, Array<RecordedEvent>>()(
  "t3/j5/test-support/serverHarness/RecordedEvents",
) {}

const recordingAnalytics = Layer.effect(
  AnalyticsService,
  Effect.gen(function* () {
    const events = yield* RecordedEvents;
    return AnalyticsService.of({
      record: Effect.fn("test.analytics.record")((event, properties = {}) =>
        Effect.sync(() => {
          events.push({ event, properties });
          return true;
        }),
      ),
      flush: Effect.void,
      recordOwners: Effect.fn("test.analytics.recordOwners")(function* () {}),
    });
  }),
).pipe(Layer.provideMerge(Layer.sync(RecordedEvents, () => [])));

const serverLayer = HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true }).pipe(
  Layer.provide(layerUpstreamWsServices),
  Layer.provideMerge(auth),
  Layer.provideMerge(recordingAnalytics),
  Layer.provideMerge(readChangesLayer),
  Layer.provideMerge(ManagedPolicy.layerTest()),
  Layer.provideMerge(FakeConnect.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "j5-ways-in-" })),
  Layer.provideMerge(
    NodeHttpServer.layer(NodeHttp.createServer, {
      host: "127.0.0.1",
      port: 0,
      disablePreemptiveShutdown: true,
    }),
  ),
  Layer.provide(ProcessRunner.layer),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

/** Starts the server for the test's scope. */
export const startServer = Effect.gen(function* () {
  const services = yield* Layer.build(serverLayer);
  const address = Context.get(services, HttpServer.HttpServer).address;
  const origin = `http://127.0.0.1:${String("port" in address ? address.port : 0)}`;
  const identity = Context.get(services, Identity.Identity);
  const connect = Context.get(services, FakeConnect.FakeConnect);
  let sent = 0;
  return {
    origin,
    /** The fake J5 Connect: its accounts, and the browser's steps there. */
    connect,
    /** An account at J5 Connect, active until the test disables it. */
    addAccount: (subject: string, name: string) => {
      connect.users.set(subject, { email: `${subject}@example.test`, name, active: true });
    },
    /** The link the server prints when it starts, which its first owner opens. */
    startupCredential: Context.get(services, EnvironmentAuth.EnvironmentAuth)
      .issueStartupPairingCredential()
      .pipe(
        Effect.map((issued) => issued.credential),
        Effect.orDie,
      ),
    /**
     * `j5 pair` run on the server's own machine with `flags`, as the CLI asks a running server:
     * the link's credential, or the refusal's message.
     */
    pairOnMachine: Effect.fn("test.pairOnMachine")(function* (flags: {
      readonly person?: string;
      readonly email?: string;
    }) {
      const issued = yield* Context.get(services, EnvironmentAuth.EnvironmentAuth).issueSession({
        subject: CLI_SESSION_SUBJECT,
        scopes: [AuthAccessWriteScope],
      });
      const request = yield* HttpClientRequest.post(`${origin}${J5_CLI_PAIRING_PATH}`).pipe(
        HttpClientRequest.bearerToken(issued.token),
        HttpClientRequest.bodyJson({
          ...flags,
          scopes: [...AuthStandardClientScopes],
          scopesGiven: false,
          withoutPerson: "refuse",
        } satisfies CliPairingRequest),
      );
      const response = yield* HttpClient.HttpClient.pipe(
        Effect.flatMap((client) => client.execute(request)),
        Effect.provide(FetchHttpClient.layer),
      );
      const body = (yield* response.json) as {
        readonly credential?: string;
        readonly message?: string;
      };
      return response.status === 200
        ? { kind: "link" as const, credential: body.credential! }
        : { kind: "refused" as const, status: response.status, message: body.message ?? "" };
    }, Effect.orDie),
    /**
     * A credential that pairs a device as a link made before links for people retired did: for
     * someone already here, or for a new person at `level` on the server.
     */
    oldLinkCredential: Effect.fn("test.oldLinkCredential")(function* (
      person:
        | { readonly personId: string }
        | { readonly name: string; readonly level: PersonLevel },
    ) {
      const people = Context.get(services, PersonAccess);
      const personId =
        "personId" in person
          ? ParticipantId.make(person.personId)
          : (yield* people.createPerson({ displayName: person.name })).personId;
      if ("level" in person) {
        yield* Context.get(services, Access).setLevel({
          personId,
          scope: { kind: "server" },
          level: person.level,
        });
      }
      return yield* mintPairingCredential({
        linkId: null,
        signInAccountId: null,
        personId,
        name: "name" in person ? person.name : null,
      }).pipe(Effect.provideContext(services));
    }, Effect.orDie),
    /** Joins J5 Connect as `j5 auth connect join` does, at this address too. */
    joinFromCli: joinedAt([origin]).pipe(Effect.provideContext(services)),
    /**
     * An MCP client `personId` approved, as the approval page issues one; returns its token. The
     * harness serves neither the MCP sign-in nor `/mcp`, so the client is checked as `/mcp` does.
     */
    mcpClientApprovedBy: Effect.fn("test.mcpClientApprovedBy")(function* (personId: string) {
      const access = Context.get(services, Access);
      const issued = yield* access.issueMcpClient(
        { generation: yield* access.ownersGeneration, approver: ParticipantId.make(personId) },
        Context.get(services, SessionStore.SessionStore).issue({
          method: "bearer-access-token",
          subject: "mcp-client",
          scopes: [AuthOrchestrationReadScope],
        }),
      );
      return issued.token;
    }, Effect.orDie),
    /**
     * Why `/mcp` refuses the MCP client holding `token`, as its credential refusal's diagnostic
     * and the tag of its cause; `null` when it lets it in. Any other failure fails the test.
     */
    mcpClientRefusal: (token: string) =>
      Context.get(services, EnvironmentAuth.EnvironmentAuth)
        .authenticateMcpClient(
          HttpServerRequest.fromWeb(
            new Request(`${origin}/mcp`, { headers: { authorization: `Bearer ${token}` } }),
          ),
        )
        .pipe(
          Effect.as(null),
          Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
            Effect.succeed({
              diagnostic: "diagnostic" in error ? (error.diagnostic ?? null) : null,
              cause:
                "cause" in error && Predicate.hasProperty(error.cause, "_tag")
                  ? String(error.cause._tag)
                  : null,
            }),
          ),
          Effect.orDie,
        ),
    /** A thread in the server's projection, for links and levels scoped to it. */
    seedThread: (id: string) => thread(id).pipe(Effect.provideContext(services), Effect.orDie),
    /**
     * The server starting again under `policy`, as far as sign-in goes: its startup leave runs
     * over the same database and sessions, and the routes keep the policy they started with.
     */
    restartUnderPolicy: (policy: ManagedPolicyDocument) =>
      Layer.build(
        Identity.confirmationLayer.pipe(
          Layer.provideMerge(Layer.fresh(Identity.layer)),
          Layer.provide(ManagedPolicy.layerTest(policy)),
        ),
      ).pipe(Effect.asVoid, Effect.provideContext(services), Effect.orDie),
    /** The J5 Connect usage events the server recorded so far (J5 Connect AC53, AC54). */
    connectEvents: () =>
      Context.get(services, RecordedEvents).filter(({ event }) => event.startsWith("j5.connect.")),
    /** The server's daily count of people with and without an account, taken now (AC54). */
    countPeople: ConnectPeopleCount.ConnectPeopleCount.pipe(
      Effect.flatMap((count) => count.record),
      Effect.provide(ConnectPeopleCount.manualLayer),
      Effect.provideContext(services),
    ),
    /**
     * A person's message to a thread as its agent will read it: stamped as the server stamps one,
     * then handed to an upstream that takes it as it is.
     */
    messageFrom: (personId: string, threadId: ThreadId, text: string) => {
      sent += 1;
      return SharedConversation.use((conversation) =>
        conversation.dispatch(
          ParticipantId.make(personId),
          {
            type: "message.dispatch",
            commandId: CommandId.make(`command:harness:${sent}`),
            threadId,
            messageId: MessageId.make(`message:harness:${sent}`),
            text,
            attachments: [],
            createdBy: "user",
            creationSource: "web",
            dispatchMode: { type: "start_immediately" },
          } as unknown as OrchestrationV2Command,
          Effect.succeed,
        ),
      ).pipe(
        Effect.map((admitted) => (admitted.type === "message.dispatch" ? admitted.text : null)),
        Effect.provide(conversationOverServer),
        Effect.provideContext(services),
        Effect.orDie,
      );
    },
    /** The server's hourly confirmation, run `hours` times an hour apart. */
    hourlyPasses: Effect.fn("test.hourlyPasses")(function* (hours: number) {
      for (let hour = 0; hour < hours; hour += 1) {
        yield* TestClock.adjust("1 hour");
        yield* identity.confirmAll;
      }
    }),
  };
});

export type TestServer = Effect.Success<typeof startServer>;
