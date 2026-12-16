import * as Layer from "effect/Layer";

import * as PeerLinks from "../../peer/PeerLinks.ts";
import { layer as lineRegistryLayer, layerRoutingHttpClient } from "./line/LineRegistry.ts";

/**
 * No address counts as this machine: J5 links same-machine servers at 127.0.0.1/[::1], and a line
 * at 127.77.x.y. The answer must still name the environment the link expects (register D49).
 */
const noOwnLoopback = (_host: string): boolean => false;

/** For every place that builds upstream's `PeerLinks`: the server's links and `j5 environment`. */
export const noOwnLoopbackLayer = Layer.succeed(PeerLinks.LoopbackHost, noOwnLoopback);

/**
 * What the server builds upstream's link services with: no address is this machine, and a line
 * host's requests travel its line. Upstream names those layers at more than one site and a layer
 * is built once, where it is first named, so every such site provides this.
 */
export const serverLinkContextLayer = Layer.merge(
  noOwnLoopbackLayer,
  layerRoutingHttpClient.pipe(Layer.provide(lineRegistryLayer)),
);
