import { J5_ARTIFACT_WS_METHODS } from "@t3tools/contracts";
import {
  J5_ACCESS_WS_METHODS,
  J5_CLIENT_READ_WS_METHODS,
  J5_PEOPLE_WS_METHODS,
  J5_PLAYBOOK_WS_METHODS,
  J5_SHARED_CONVERSATION_WS_METHODS,
} from "@t3tools/contracts/j5";

/** J5's streams, which join upstream's `EnvironmentSubscriptionRpcTag`. */
export type J5EnvironmentSubscriptionRpcTag =
  | typeof J5_ARTIFACT_WS_METHODS.subscribeArtifactChanges
  | typeof J5_PLAYBOOK_WS_METHODS.subscribeChanges
  | typeof J5_CLIENT_READ_WS_METHODS.subscribeReadChanges
  // A person's level on one thread, who reaches a thread or project, and who wrote in a
  // shared conversation (packages/contracts/src/j5/access.ts, people.ts, sharedConversation.ts).
  | typeof J5_ACCESS_WS_METHODS.subscribeThreadLevel
  | typeof J5_PEOPLE_WS_METHODS.subscribeScopePeopleChanges
  | typeof J5_SHARED_CONVERSATION_WS_METHODS.subscribeThreadAuthorsChanges;
