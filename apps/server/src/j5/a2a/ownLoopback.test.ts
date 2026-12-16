// @effect-diagnostics nodeBuiltinImport:off - inspect the production layer wiring without starting a server.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";

it("gives every site that can build the shared peer layers J5's link context", () => {
  const src = NodePath.resolve(import.meta.dirname, "../..");
  // Case 118: the server supplies loopback and routing in two layers. The standalone CLI
  // needs only loopback. A new site can build the memoized services before any of these.
  const sites = new Map([
    [
      "orchestration-v2/runtimeLayer.ts",
      `Layer.provide(PeerMcpClient.layer.pipe(Layer.provideMerge(PeerLinks.layer))),
       Layer.provide(J5ServerLinkContext)`,
    ],
    [
      "server.ts",
      `Layer.provideMerge(PeerMcpClient.layer),
       Layer.provideMerge(J5EnvironmentLinksLive),
       Layer.provide(J5LineRoutingHttpClient.pipe(Layer.provide(J5LineRegistryLive)))`,
    ],
    [
      "j5/a2a/EnvironmentLinkService.ts",
      "Layer.provide(PeerLinks.layer), Layer.provide(noOwnLoopbackLayer)",
    ],
    ["cli/environment.ts", "PeerLinks.layer.pipe(Layer.provide(noOwnLoopbackLayer),"],
  ]);
  const compact = (text: string) => text.replace(/^\s*\/\/.*$/gm, "").replace(/\s+/g, "");
  const missing: string[] = [];
  for (const file of NodeFS.globSync("**/*.ts", {
    cwd: src,
    exclude: ["**/*.test.ts", "**/*.testkit.ts"],
  })) {
    const source = NodeFS.readFileSync(NodePath.join(src, file), "utf8");
    if (!/PeerLinks|PeerMcpClient/.test(source)) continue;
    const path = file.replaceAll(NodePath.sep, "/");
    const site = sites.get(path);
    const remaining = site ? compact(source).replace(compact(site), "") : compact(source);
    for (const layer of remaining.match(/(?:PeerLinks|PeerMcpClient)\.layer\b/g) ?? []) {
      missing.push(`${path} builds ${layer} without a recognized serverLinkContextLayer`);
    }
  }
  assert.deepStrictEqual(missing, []);
});
