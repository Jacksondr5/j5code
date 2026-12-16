import { assert, it } from "@effect/vitest";
import { EnvironmentId, type PeerLink, PeerLinkError } from "@t3tools/contracts";
import { J5_LINK_SESSION_API_PATH } from "@t3tools/contracts/j5";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  EnvironmentLinkService,
  layer as environmentLinksLayer,
  layerOver,
  LINE_WAIT,
} from "./EnvironmentLinkService.ts";
import { noOwnLoopbackLayer, serverLinkContextLayer } from "./ownLoopback.ts";
import { LineClosedError } from "./line/LineMux.ts";
import { LineRegistry, type LineUp } from "./line/LineRegistry.ts";

const home = EnvironmentId.make("environment-home");
const work = EnvironmentId.make("environment-work");
const workUrl = "https://work.example";

const workLink: PeerLink = {
  environmentId: work,
  label: "Work",
  urls: [workUrl],
  access: "approval-required",
  linkedAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
  expiresAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
  lastReachedAt: null,
  lastError: null,
};

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

/** Work as the link reaches it: how its link exists here, and what its session route answers. */
const makeLayer = (input: {
  readonly resolve: "linked" | PeerLinkError;
  /** The session route's status, or null when Work does not answer. */
  readonly answer: number | null;
  readonly seen: Array<Seen>;
  readonly unlinked: Array<string>;
  /** What upstream's unlink answers. */
  readonly unlink?: { readonly removed: boolean; readonly endedThere: boolean };
  /** The addresses upstream's link was asked to link at, in order. */
  readonly linkedAt?: Array<string>;
  /** What upstream's linkUnlessLinked finds. */
  readonly alreadyLinked?: boolean;
  /** The lines up here, each as it comes up, and when a link started to wait for one. */
  readonly lines?: {
    readonly up: Set<string>;
    readonly ups: PubSub.PubSub<LineUp>;
    readonly waiting: Deferred.Deferred<void>;
  };
}) =>
  layerOver.pipe(
    Layer.provide(
      Layer.mock(LineRegistry)({
        connect: () => new LineClosedError("Not used here."),
        currentLineId: () => null,
        isUp: (host) => input.lines?.up.has(host) === true,
        subscribeUps:
          input.lines === undefined
            ? Effect.succeed(Stream.never)
            : PubSub.subscribe(input.lines.ups).pipe(
                Effect.map(Stream.fromSubscription),
                Effect.tap(() => Deferred.succeed(input.lines!.waiting, undefined)),
              ),
      }),
    ),
    Layer.provide(
      Layer.mock(PeerLinks.PeerLinks)({
        link: (link) =>
          Effect.sync(() => {
            input.linkedAt?.push(link.url);
            return workLink;
          }),
        linkUnlessLinked: () =>
          Effect.succeed({ link: workLink, alreadyLinked: input.alreadyLinked === true }),
        resolve: () =>
          input.resolve === "linked"
            ? Effect.succeed({
                link: workLink,
                url: workUrl,
                token: "work-token",
                capabilities: { repositoryIdentity: true },
              })
            : Effect.fail(input.resolve),
        get: () => Effect.succeedSome(workLink),
        unlink: (environmentId) =>
          Effect.sync(() => {
            input.unlinked.push(environmentId);
            return input.unlink ?? { removed: true, endedThere: false };
          }),
      }),
    ),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          input.seen.push({
            method: request.method,
            url: request.url,
            authorization: request.headers.authorization,
            body:
              request.body._tag === "Uint8Array" ? JSON.parse(request.body.body.toString()) : null,
          });
          return input.answer === null
            ? Effect.fail(
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.TransportError({
                    request,
                    description: "ECONNREFUSED",
                  }),
                }),
              )
            : Effect.succeed(
                HttpClientResponse.fromWeb(request, new Response(null, { status: input.answer })),
              );
        }),
      ),
    ),
    Layer.provide(
      Layer.mock(ServerEnvironment.ServerEnvironment)({ getEnvironmentId: Effect.succeed(home) }),
    ),
  );

const sessionUrl = `${workUrl}${J5_LINK_SESSION_API_PATH}`;

it.effect("tells the other server which server holds a new link, whatever it answers", () =>
  Effect.gen(function* () {
    for (const answer of [204, 404, null]) {
      const seen: Array<Seen> = [];
      const linked = yield* PeerLinks.PeerLinks.pipe(
        Effect.flatMap((links) =>
          links.link({ url: workUrl, pairingCode: "code", access: "approval-required" }),
        ),
        Effect.provide(makeLayer({ resolve: "linked", answer, seen, unlinked: [] })),
      );
      assert.equal(linked.environmentId, work, `the link stands when Work answers ${answer}`);
      assert.deepStrictEqual(seen, [
        {
          method: "PUT",
          url: sessionUrl,
          authorization: "Bearer work-token",
          body: { environmentId: home },
        },
      ]);
    }
  }),
);

it.effect("waits for a poller's line before linking through it, and no longer than the bound", () =>
  Effect.gen(function* () {
    const lineUrl = "http://127.77.0.1:1";
    const linkThroughLine = Effect.fn("test.linkThroughLine")(function* (linkedAt: Array<string>) {
      const lines = {
        up: new Set<string>(),
        ups: yield* PubSub.unbounded<LineUp>(),
        waiting: yield* Deferred.make<void>(),
      };
      const context = yield* Layer.build(
        makeLayer({ resolve: "linked", answer: 204, seen: [], unlinked: [], linkedAt, lines }),
      );
      const linking = yield* Effect.forkChild(
        Context.get(context, PeerLinks.PeerLinks).link({
          url: lineUrl,
          pairingCode: "code",
          access: "approval-required",
        }),
      );
      yield* Deferred.await(lines.waiting);
      return { lines, linking };
    });

    const arrives: Array<string> = [];
    const arriving = yield* linkThroughLine(arrives);
    assert.deepStrictEqual(arrives, [], "nothing is linked while the line is down");
    // Another server's line coming up is not this one's.
    yield* PubSub.publish(arriving.lines.ups, { environmentId: "environment-desk", lineId: "a" });
    arriving.lines.up.add("127.77.0.1");
    yield* PubSub.publish(arriving.lines.ups, { environmentId: work, lineId: "b" });
    yield* Fiber.join(arriving.linking);
    assert.deepStrictEqual(arrives, [lineUrl]);

    const never: Array<string> = [];
    const absent = yield* linkThroughLine(never);
    yield* TestClock.adjust(LINE_WAIT);
    yield* Fiber.join(absent.linking);
    assert.deepStrictEqual(never, [lineUrl], "past the bound the link goes on, to fail as usual");
  }),
);

it.effect("forgets a link and says whether the other server ended its session", () =>
  Effect.gen(function* () {
    const cases = [
      { name: "ended there", unlink: { removed: true, endedThere: true }, revoked: true },
      { name: "not confirmed there", unlink: { removed: true, endedThere: false }, revoked: false },
      {
        name: "unknown here, so it holds no session",
        unlink: { removed: false, endedThere: false },
        revoked: true,
      },
    ] as const;
    for (const row of cases) {
      const seen: Array<Seen> = [];
      const unlinked: Array<string> = [];
      const outcome = yield* EnvironmentLinkService.pipe(
        Effect.flatMap((links) => links.forget({ environmentId: work })),
        Effect.provide(
          makeLayer({ resolve: "linked", answer: 204, seen, unlinked, unlink: row.unlink }),
        ),
      );
      // Upstream's unlink asks the other server itself; J5 sends nothing of its own.
      assert.deepStrictEqual(seen, [], row.name);
      assert.deepStrictEqual(unlinked, [work], row.name);
      assert.equal(outcome.removed, row.unlink.removed, row.name);
      assert.equal(outcome.sessionRevoked, row.revoked, row.name);
      assert.equal(
        outcome.detail,
        row.revoked
          ? null
          : "Work did not confirm that it ended the link's session. The session stays there until it runs out or is revoked in that server's Settings → Sharing & access.",
        row.name,
      );
    }
  }),
);

it.effect("claims a link linkUnlessLinked makes, and leaves one it finds alone", () =>
  Effect.gen(function* () {
    for (const alreadyLinked of [false, true]) {
      const seen: Array<Seen> = [];
      const result = yield* PeerLinks.PeerLinks.pipe(
        Effect.flatMap((links) =>
          links.linkUnlessLinked({
            url: workUrl,
            pairingCode: "code",
            access: "approval-required",
          }),
        ),
        Effect.provide(
          makeLayer({ resolve: "linked", answer: 204, seen, unlinked: [], alreadyLinked }),
        ),
      );
      assert.equal(result.alreadyLinked, alreadyLinked);
      assert.deepStrictEqual(
        seen.map((request) => request.method),
        alreadyLinked ? [] : ["PUT"],
        alreadyLinked ? "a link already there was claimed when made" : "a new link is claimed",
      );
    }
  }),
);

/** Upstream's links with J5's loopback rule, where every address answers as `answeringAs`. */
const linksAnsweringAs = (answeringAs: string) =>
  Layer.build(
    PeerLinks.layer.pipe(
      Layer.provideMerge(ServerSettings.layerTest({ linkedEnvironmentsEnabled: true })),
      Layer.provideMerge(Sqlite.layerMemory),
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  environmentId: answeringAs,
                  label: "Other",
                  platform: { os: "linux", arch: "x64" },
                  serverVersion: "0.0.0-test",
                  capabilities: {
                    repositoryIdentity: true,
                    mcpModeLimitHeader: true,
                    linkFence: true,
                  },
                }),
              ),
            ),
          ),
        ),
      ),
      Layer.provide(noOwnLoopbackLayer),
      Layer.provide(
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(home),
          getDescriptor: Effect.succeed({ environmentId: home, label: "Home" } as never),
        }),
      ),
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "j5-link-loopback-" })),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ).pipe(Effect.map((context) => Context.get(context, PeerLinks.PeerLinks)));

it.effect("names a line, not its address, when signing in to it fails", () =>
  Effect.scoped(
    Effect.gen(function* () {
      // The line answers as the expected environment, then answers the sign-in with no client.
      const links = yield* linksAnsweringAs(work);
      const failed = yield* links
        .link({
          url: "http://127.77.0.1:1",
          pairingCode: "unused",
          access: "auto",
          expectedEnvironmentId: work,
          expectedLabel: "Work",
        })
        .pipe(Effect.flip);
      assert.include(failed.message, "Its line");
      assert.notInclude(failed.message, "127.77.0.1");
    }),
  ),
);

it.effect("probes a same-machine server and a line instead of calling them this machine", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const links = yield* linksAnsweringAs("environment-other");
      for (const [url, shown] of [
        ["http://127.0.0.1:3773", "http://127.0.0.1:3773"],
        ["http://[::1]:3773", "http://[::1]:3773"],
        ["http://127.77.0.1:1", "Its line"],
      ] as const) {
        const failed = yield* links
          .link({
            url,
            pairingCode: "unused",
            access: "auto",
            expectedEnvironmentId: work,
            expectedLabel: "Work",
          })
          .pipe(Effect.flip);
        assert.equal(
          failed.message,
          `This environment could not reach Work: ${shown} answered as another environment, Other.`,
          url,
        );
      }
    }),
  ),
);

it.effect("builds upstream's links as J5's when another site of the server builds them first", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const plainClientSaw: Array<string> = [];
      const others = Layer.mergeAll(
        ServerSettings.layerTest({ linkedEnvironmentsEnabled: true }),
        Sqlite.layerMemory,
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request, url) => {
            plainClientSaw.push(url.hostname);
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  environmentId: "environment-other",
                  label: "Other",
                  platform: { os: "linux", arch: "x64" },
                  serverVersion: "0.0.0-test",
                  capabilities: { repositoryIdentity: true },
                }),
              ),
            );
          }),
        ),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(home),
          getDescriptor: Effect.succeed({ environmentId: home, label: "Home" } as never),
        }),
      ).pipe(
        Layer.provideMerge(ServerSecretStore.layer),
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "j5-link-sites-" })),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      );
      // The orchestration runtime's naming of the links for upstream's workflows, word for word.
      const workflowSite = PeerMcpClient.layer.pipe(Layer.provideMerge(PeerLinks.layer));
      const linkTo = (links: PeerLinks.PeerLinks["Service"], url: string) =>
        links
          .link({
            url,
            pairingCode: "unused",
            access: "auto",
            expectedEnvironmentId: work,
            expectedLabel: "Work",
          })
          .pipe(
            Effect.flip,
            Effect.map((failed) => failed.message),
          );
      // The server's own links, built after that site in one build, as `server.ts` builds them.
      const serverLinksAfter = <E, R>(site: Layer.Layer<PeerLinks.PeerLinks, E, R>) =>
        Layer.build(environmentLinksLayer.pipe(Layer.provide(site), Layer.provide(others))).pipe(
          Effect.map((context) => Context.get(context, PeerLinks.PeerLinks)),
        );

      // A layer is built once, by its first site: without J5's context there, J5's own links
      // take a same-machine server for this machine.
      assert.equal(
        yield* linkTo(yield* serverLinksAfter(workflowSite), "http://127.0.0.1:3773"),
        "This environment could not reach Work: http://127.0.0.1:3773 is this machine, not Work.",
      );
      assert.equal(
        yield* linkTo(
          yield* serverLinksAfter(workflowSite.pipe(Layer.provide(serverLinkContextLayer))),
          "http://127.0.0.1:3773",
        ),
        "This environment could not reach Work: http://127.0.0.1:3773 answered as another environment, Other.",
      );

      // The same context gives that site the client that sends a line host down its line, at once
      // when none is up, and every other address to the plain client.
      const context = yield* Layer.build(serverLinkContextLayer.pipe(Layer.provide(others)));
      const client = Context.get(context, HttpClient.HttpClient);
      plainClientSaw.length = 0;
      const overLine = yield* client.get("http://127.77.0.1:1/").pipe(Effect.flip);
      assert.strictEqual(overLine._tag, "HttpClientError");
      yield* client.get("http://127.0.0.1:3773/");
      assert.deepStrictEqual(plainClientSaw, ["127.0.0.1"]);
    }),
  ),
);
