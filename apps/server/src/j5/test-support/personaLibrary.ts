import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { stringify as yaml } from "yaml";

import { ServerConfig } from "../../config.ts";
import { makeAgentPersonaLibrary } from "../agents/agentPersonaLibrary.ts";
import type { AgentPersonaDefinition } from "../agents/agentPersonas.ts";

/** Tests opt into their persona definitions through the same import path as a person. */
export const importPersonas = Effect.fn("test.importPersonas")(function* (
  definitions: ReadonlyArray<AgentPersonaDefinition>,
) {
  const library = yield* makeAgentPersonaLibrary;
  yield* library.importFiles({
    files: definitions.map((definition) => ({
      name: `${definition.id}.yaml`,
      content: yaml(definition),
    })),
    replaceExisting: false,
  });
});

export const personaLibraryLayer = (
  prefix: string,
  definitions: ReadonlyArray<AgentPersonaDefinition>,
) =>
  Layer.effectDiscard(importPersonas(definitions)).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
