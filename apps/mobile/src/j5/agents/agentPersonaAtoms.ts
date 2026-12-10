import { createAgentPersonaEnvironmentAtoms } from "@t3tools/client-runtime/j5/agentPersonaAtoms";

import { connectionAtomRuntime } from "../../connection/runtime";

export const agentPersonaEnvironment = createAgentPersonaEnvironmentAtoms(connectionAtomRuntime);
