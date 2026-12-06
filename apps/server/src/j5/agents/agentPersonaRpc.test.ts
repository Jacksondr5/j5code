import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  J5_AGENT_PERSONA_WS_METHODS,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { requiredScopeForRpcMethod } from "../../auth/RpcAuthorization.ts";
import { AgentPersonaLibraryError } from "./agentPersonaLibrary.ts";
import { catalogError } from "./agentPersonaRpc.ts";

const decodeJsonObject = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({})));

describe("agent persona RPC scopes", () => {
  it("requires an Owner's settings permission to import, edit, toggle, or remove persona definitions", () => {
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.editImportedAgentPersona)).toBe(
      AuthSettingsWriteScope,
    );
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.removeAgentPersona)).toBe(
      AuthSettingsWriteScope,
    );
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.restoreSourceAgentPersona)).toBe(
      AuthSettingsWriteScope,
    );
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.createAgentPersona)).toBe(
      AuthSettingsWriteScope,
    );
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.readAgentPersona)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.removeSourceAgentPersona)).toBe(
      AuthSettingsWriteScope,
    );
    expect(
      requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.setImportedAgentPersonaEnabled),
    ).toBe(AuthSettingsWriteScope);
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaCatalog)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.importAgentPersonas)).toBe(
      AuthSettingsWriteScope,
    );
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.removeImportedAgentPersona)).toBe(
      AuthSettingsWriteScope,
    );
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaUsage)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(
      requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaLibrarySources),
    ).toBe(AuthOrchestrationReadScope);
    expect(
      requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.setAgentPersonaLibraryFolders),
    ).toBe(AuthSettingsWriteScope);
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.setAgentPersonaEnabled)).toBe(
      AuthSettingsWriteScope,
    );
    for (const method of [
      J5_AGENT_PERSONA_WS_METHODS.listAgentPersonaImportFiles,
      J5_AGENT_PERSONA_WS_METHODS.readAgentPersonaImportFiles,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthSettingsWriteScope);
    }
    expect(requiredScopeForRpcMethod(J5_AGENT_PERSONA_WS_METHODS.getAgentHandoffs)).toBe(
      AuthOrchestrationReadScope,
    );
  });
});

describe("agent persona RPC errors", () => {
  it.effect("send the plain message, without the server's error name", () =>
    Effect.gen(function* () {
      expect(
        catalogError(new AgentPersonaLibraryError({ message: "Folder does not exist." })).message,
      ).toBe("Folder does not exist.");
      const schemaError = yield* Effect.flip(decodeJsonObject("{"));
      expect(catalogError(schemaError).message).toBe("Expected a valid JSON string");
    }),
  );
});
