import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";

import { EnvironmentAuthorizationError } from "../auth.ts";
import { NonNegativeInt, ProjectId } from "../baseSchemas.ts";
import { J5ActionError } from "./actionError.ts";

export const ARTIFACT_READ_PATH = "/api/j5/artifacts/read";

export const ArtifactEntry = Schema.Struct({
  path: Schema.String,
  byteLength: NonNegativeInt,
  modifiedAt: Schema.NullOr(Schema.String),
});
export type ArtifactEntry = typeof ArtifactEntry.Type;

export const ArtifactContent = Schema.Struct({
  path: Schema.String,
  byteLength: NonNegativeInt,
  encoding: Schema.Literals(["utf8", "base64"]),
  content: Schema.String,
});
export type ArtifactContent = typeof ArtifactContent.Type;

export const ArtifactReadInput = Schema.Struct({
  path: Schema.String,
});
export type ArtifactReadInput = typeof ArtifactReadInput.Type;

export const ArtifactWriteInput = Schema.Struct({
  path: Schema.String,
  content: Schema.String,
});
export type ArtifactWriteInput = typeof ArtifactWriteInput.Type;

export const ArtifactWriteResult = Schema.Struct({
  artifact: ArtifactEntry,
  logicalPath: Schema.String,
});
export type ArtifactWriteResult = typeof ArtifactWriteResult.Type;

export class ArtifactMcpFailure extends Schema.TaggedError<ArtifactMcpFailure>()(
  "ArtifactMcpFailure",
  {
    code: Schema.Literals([
      "capability_denied",
      "thread_not_found",
      "invalid_request",
      "operation_failed",
    ]),
    message: Schema.String,
  },
) {}

export const ArtifactListRequest = Schema.Struct({
  projectId: ProjectId,
});
export type ArtifactListRequest = typeof ArtifactListRequest.Type;

export const ArtifactListResponse = Schema.Struct({
  entries: Schema.Array(ArtifactEntry),
});
export type ArtifactListResponse = typeof ArtifactListResponse.Type;

export const ArtifactReadRequest = Schema.Struct({
  projectId: ProjectId,
  path: Schema.String,
});
export type ArtifactReadRequest = typeof ArtifactReadRequest.Type;

export const ArtifactWatchInput = Schema.Struct({
  projectId: ProjectId,
});
export type ArtifactWatchInput = typeof ArtifactWatchInput.Type;

export const ArtifactChangeEvent = Schema.Struct({
  projectId: ProjectId,
  revision: NonNegativeInt,
});
export type ArtifactChangeEvent = typeof ArtifactChangeEvent.Type;

export class ArtifactWatchError extends Schema.TaggedError<ArtifactWatchError>()(
  "ArtifactWatchError",
  {
    projectId: ProjectId,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export const ArtifactDeleteRequest = Schema.Struct({
  projectId: ProjectId,
  path: Schema.String,
});
export type ArtifactDeleteRequest = typeof ArtifactDeleteRequest.Type;

export const ArtifactDeleteResponse = Schema.Struct({
  deleted: Schema.Literal(true),
});
export type ArtifactDeleteResponse = typeof ArtifactDeleteResponse.Type;

/**
 * The J5 artifact WebSocket surface: the stream that tells a client a project's artifacts
 * directory changed, the list, and the permanent delete. Reading one artifact stays an HTTP route
 * (`ARTIFACT_READ_PATH`): its content can be megabytes, which upstream keeps off the socket. Lives in its own group, merged into the upstream group in one place, so
 * upstream's method table and RPC list stay untouched.
 */
export const J5_ARTIFACT_WS_METHODS = {
  subscribeArtifactChanges: "j5.artifacts.subscribeChanges",
  listArtifacts: "j5.artifacts.list",
  deleteArtifact: "j5.artifacts.delete",
  deleteAllArtifacts: "j5.artifacts.deleteAll",
} as const;

const WsJ5SubscribeArtifactChangesRpc = Rpc.make(J5_ARTIFACT_WS_METHODS.subscribeArtifactChanges, {
  payload: ArtifactWatchInput,
  success: ArtifactChangeEvent,
  error: Schema.Union([ArtifactWatchError, EnvironmentAuthorizationError]),
  stream: true,
});

export const J5ArtifactRpcGroup = RpcGroup.make(
  WsJ5SubscribeArtifactChangesRpc,
  Rpc.make(J5_ARTIFACT_WS_METHODS.listArtifacts, {
    payload: ArtifactListRequest,
    success: ArtifactListResponse,
    error: Schema.Union([J5ActionError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(J5_ARTIFACT_WS_METHODS.deleteArtifact, {
    payload: ArtifactDeleteRequest,
    success: ArtifactDeleteResponse,
    error: Schema.Union([J5ActionError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(J5_ARTIFACT_WS_METHODS.deleteAllArtifacts, {
    payload: ArtifactListRequest,
    success: ArtifactDeleteResponse,
    error: Schema.Union([J5ActionError, EnvironmentAuthorizationError]),
  }),
);
