// @effect-diagnostics nodeBuiltinImport:off - the server listens on a real loopback port.
import * as NodeHttp from "node:http";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentHttpApi } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpRouter, HttpServer } from "effect/http";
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
import * as Ws from "../../ws.ts";
import { humanPersonRegistryLayer } from "../a2a/HumanPersonRegistry.ts";
import { layer as readChangesLayer } from "../a2a/ReadChanges.ts";
import * as Identity from "../identity/Identity.ts";
import { identityHttpRouteLayer } from "../identity/IdentityHttp.ts";
import { layerSuspensionGate } from "../identity/SuspensionGate.ts";
import * as FakeConnect from "../identity/test-support/fakeConnect.ts";
import { joinedAt } from "../identity/test-support/signIn.ts";
import { layer as accessLayer } from "../sharing/Access.ts";
import { layerGatedEnvironmentAuth } from "../sharing/AccessGate.ts";
import { linkHttpRouteLayer } from "../sharing/LinkHttp.ts";
import { layer as linksLayer } from "../sharing/Links.ts";
import { peopleLayer as peopleRecordsLayer } from "../sharing/PairingIntents.ts";
import { layer as peopleLayer } from "../sharing/People.ts";
import { PersonAccess } from "../sharing/PersonAccess.ts";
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
  Ws.layer,
);

/**
 * Auth, people and sign-in as `gateEnvironmentAuth` composes them for the server, without the
 * hourly confirmation: a test runs each pass at the hour it means (`hourlyPasses`).
 */
const people = peopleLayer.pipe(
  Layer.provideMerge(Identity.layer),
  Layer.provideMerge(linksLayer),
  Layer.provideMerge(layerGatedEnvironmentAuth),
  Layer.provideMerge(layerSuspensionGate),
  Layer.provideMerge(accessLayer),
  Layer.provideMerge(
    EnvironmentAuth.layer.pipe(
      Layer.provideMerge(peopleRecordsLayer),
      // The host's own operator, whom the server records at start (`a2a/runtimeLayer.ts`).
      Layer.provideMerge(humanPersonRegistryLayer),
      Layer.provideMerge(SqlitePersistence.layerConfig),
      Layer.provideMerge(ServerEnvironment.layer),
      Layer.provideMerge(ServerSecretStore.layer),
    ),
  ),
);

const serverLayer = HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true }).pipe(
  Layer.provide(layerUpstreamWsServices),
  Layer.provideMerge(people),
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
  const port = "port" in address ? address.port : 0;
  const origin = `http://127.0.0.1:${String(port)}`;
  const identity = Context.get(services, Identity.Identity);
  const connect = Context.get(services, FakeConnect.FakeConnect);
  const withServices = <A, E>(
    effect: Effect.Effect<A, E, Identity.Identity | FakeConnect.FakeConnect>,
  ) => effect.pipe(Effect.provideContext(services));
  return {
    origin,
    /** The fake J5 Connect: its accounts, and the browser's steps there. */
    connect,
    identity,
    people: Context.get(services, PersonAccess),
    auth: Context.get(services, EnvironmentAuth.EnvironmentAuth),
    sessions: Context.get(services, SessionStore.SessionStore),
    /** The server's J5 Connect client, to check nothing reaches J5 Connect by another way. */
    client: Context.get(services, HttpClient.HttpClient),
    /** An account at J5 Connect, active unless disabled later. */
    addAccount: (subject: string, name: string) => {
      connect.users.set(subject, { email: `${subject}@example.test`, name, active: true });
    },
    /** The link the server prints when it starts, which its first owner opens (AC2). */
    startupCredential: upstreamCredential(
      Context.get(services, EnvironmentAuth.EnvironmentAuth).issueStartupPairingCredential(),
    ),
    /**
     * Joins J5 Connect as `j5 auth connect join` does, at this address too, so its sign-in
     * comes back here.
     */
    joinFromCli: withServices(joinedAt([origin])),
    /** The server's hourly confirmation, run `hours` times an hour apart. */
    hourlyPasses: Effect.fn("test.hourlyPasses")(function* (hours: number) {
      for (let hour = 0; hour < hours; hour += 1) {
        yield* TestClock.adjust("1 hour");
        yield* identity.confirmAll;
      }
    }),
  };
});

const upstreamCredential = <E>(issued: Effect.Effect<{ readonly credential: string }, E>) =>
  issued.pipe(
    Effect.map((result) => result.credential),
    Effect.orDie,
  );

export type TestServer = Effect.Success<typeof startServer>;
