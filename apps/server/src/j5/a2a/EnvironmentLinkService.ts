import { EnvironmentId, type PeerLinkError } from "@t3tools/contracts";
import {
  J5_LINK_SESSION_API_PATH,
  type ForgetEnvironmentLinkRequest,
  type ForgetEnvironmentLinkResponse,
} from "@t3tools/contracts/j5";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import { isLineHost } from "./line/lineAddress.ts";
import { noOwnLoopbackLayer } from "./ownLoopback.ts";
import { layer as lineRegistryLayer, LineRegistry } from "./line/LineRegistry.ts";

const LINK_SESSION_TIMEOUT = Duration.seconds(10);
/** How long a link through a line waits for that line: a poller opens it within seconds. */
export const LINE_WAIT = Duration.seconds(15);

/**
 * What J5 adds to a link this server holds: the other server is told which server holds the
 * link's session, so server removal and Crew seats can identify it, and forgetting maps upstream's
 * unlink outcome into J5's RPC shape.
 */
export class EnvironmentLinkService extends Context.Service<
  EnvironmentLinkService,
  {
    /** Forget the link here and ask the other server to end its session through upstream's unlink. */
    readonly forget: (
      input: ForgetEnvironmentLinkRequest,
    ) => Effect.Effect<ForgetEnvironmentLinkResponse, PeerLinkError>;
  }
>()("t3/j5/a2a/EnvironmentLinkService") {}

const makeServices = Effect.gen(function* () {
  const links = yield* PeerLinks.PeerLinks;
  // The link's token goes only to the origin it was made for, as upstream's link client does.
  const httpClient = HttpClient.transform(yield* HttpClient.HttpClient, (response) =>
    Effect.provideService(response, FetchHttpClient.RequestInit, { redirect: "manual" }),
  );
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const lines = yield* LineRegistry;

  const claimSession = (resolved: PeerLinks.ResolvedPeerLink, body: unknown) =>
    httpClient
      .execute(
        HttpClientRequest.put(`${resolved.url}${J5_LINK_SESSION_API_PATH}`).pipe(
          HttpClientRequest.setHeader("authorization", `Bearer ${resolved.token}`),
          HttpClientRequest.setBody(HttpBody.text(JSON.stringify(body), "application/json")),
        ),
      )
      .pipe(Effect.timeout(LINK_SESSION_TIMEOUT));

  /** Best effort: a link whose session was never claimed still works, and still expires. */
  const claim = Effect.fn("j5.a2a.environmentLinks.claim")(
    function* (environmentId: EnvironmentId) {
      const resolved = yield* links.resolve(environmentId);
      const self = yield* environment.getEnvironmentId;
      const response = yield* claimSession(resolved, { environmentId: self });
      if (response.status !== 204) {
        yield* Effect.logWarning("A linked environment did not record this link's session", {
          environmentId,
          status: response.status,
        });
      }
    },
    Effect.ignoreCause({ log: true }),
  );

  const forget: EnvironmentLinkService["Service"]["forget"] = Effect.fn(
    "j5.a2a.environmentLinks.forget",
  )(function* (input) {
    const environmentId = EnvironmentId.make(input.environmentId);
    const existing = yield* links.get(environmentId).pipe(Effect.orElseSucceed(Option.none));
    const { removed, endedThere } = yield* links.unlink(environmentId);
    if (!removed || endedThere) {
      return { removed, sessionRevoked: true, detail: null };
    }
    const label = Option.isSome(existing) ? existing.value.label : environmentId;
    return {
      removed,
      sessionRevoked: false,
      detail: `${label} did not confirm that it ended the link's session. The session stays there until it runs out or is revoked in that server's Settings → Sharing & access.`,
    };
  });

  /**
   * A server that has just been set up to poll this one opens its line a moment later. Linking it
   * in the same breath waits for that line, on the registry's own signal; past the bound the link
   * goes on and fails as any link to a server that does not answer does.
   */
  const awaitLine = Effect.fn("j5.a2a.environmentLinks.awaitLine")(
    function* (host: string) {
      const ups = yield* lines.subscribeUps;
      if (lines.isUp(host)) return;
      yield* ups.pipe(
        Stream.filter(() => lines.isUp(host)),
        Stream.runHead,
      );
    },
    Effect.scoped,
    Effect.timeoutOption(LINE_WAIT),
  );

  const link: PeerLinks.PeerLinks["Service"]["link"] = Effect.fn("j5.a2a.environmentLinks.link")(
    function* (input) {
      const host = URL.parse(input.url)?.hostname ?? "";
      if (isLineHost(host)) yield* awaitLine(host);
      const linked = yield* links.link(input);
      yield* claim(linked.environmentId);
      return linked;
    },
  );
  /** A link it leaves alone was claimed when it was made. */
  const linkUnlessLinked: PeerLinks.PeerLinks["Service"]["linkUnlessLinked"] = Effect.fn(
    "j5.a2a.environmentLinks.linkUnlessLinked",
  )(function* (input) {
    const host = URL.parse(input.url)?.hostname ?? "";
    if (isLineHost(host)) yield* awaitLine(host);
    const result = yield* links.linkUnlessLinked(input);
    if (!result.alreadyLinked) yield* claim(result.link.environmentId);
    return result;
  });
  const claimingLinks = PeerLinks.PeerLinks.of({ ...links, link, linkUnlessLinked });

  return Context.make(PeerLinks.PeerLinks, claimingLinks).pipe(
    Context.add(EnvironmentLinkService, EnvironmentLinkService.of({ forget })),
  );
});

/** Over whichever `PeerLinks` it is given: upstream's in the server, a stand-in under test. */
export const layerOver = Layer.effectContext(makeServices);

/**
 * Upstream's `PeerLinks` with every new link's session claimed, and J5's forget beside it. It
 * takes upstream's layer underneath, so every caller of `PeerLinks` gets the claiming one.
 */
export const layer = layerOver.pipe(
  Layer.provide(PeerLinks.layer),
  Layer.provide(noOwnLoopbackLayer),
  // The one registry: Effect builds this layer once however many layers name it.
  Layer.provide(lineRegistryLayer),
);
