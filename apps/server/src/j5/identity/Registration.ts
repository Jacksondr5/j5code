import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

/**
 * A J5 Connect's self-registration, from the server's side (`infra/j5-connect/register.py`). The
 * server starts a registration and holds the claim token; its owner's browser signs in at the J5
 * Connect, which decides under its own policy whether that account may add servers; the server
 * then claims its new client, or the refusal, with the token.
 */

export class RegistrationError extends Schema.TaggedError<RegistrationError>()(
  "RegistrationError",
  {
    stage: Schema.Literals(["start", "claim"]),
    /** The HTTP status it answered with; absent when it gave no readable answer. */
    httpStatus: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.stage === "start"
      ? "J5 Connect did not start a registration for this server."
      : "J5 Connect did not hand over this server's registration.";
  }
}

const REQUEST_TIMEOUT = "15 seconds";

const Started = Schema.Struct({
  id: Schema.String,
  claimToken: Schema.String,
  authorizeUrl: Schema.String,
});
export type Started = typeof Started.Type;

const Claimed = Schema.Union([
  /** `subject` is the account J5 Connect let add the server, as its ID tokens name it. */
  Schema.Struct({ clientId: Schema.String, clientSecret: Schema.String, subject: Schema.String }),
  Schema.Struct({ error: Schema.Literal("not_allowed"), account: Schema.NullOr(Schema.String) }),
]);
export type Claimed = typeof Claimed.Type;

const decodeStarted = Schema.decodeUnknownEffect(Started);
const decodeClaimed = Schema.decodeUnknownEffect(Claimed);

const send = Effect.fn("j5.identity.registration.send")(function* (
  stage: RegistrationError["stage"],
  request: HttpClientRequest.HttpClientRequest,
  expected: number,
) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.execute(request).pipe(
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.mapError((cause) => new RegistrationError({ stage, cause })),
  );
  if (response.status !== expected) {
    return yield* new RegistrationError({ stage, httpStatus: response.status });
  }
  return yield* response.json.pipe(
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.mapError(
      (cause) => new RegistrationError({ stage, httpStatus: response.status, cause }),
    ),
  );
});

const registrationsUrl = (issuer: string) => `${issuer.replace(/\/$/, "")}/j5/registrations`;

/**
 * Starts a registration. The browser is sent only to the J5 Connect itself, so a sign-in page
 * it names on another origin is refused.
 */
export const start = Effect.fn("j5.identity.registration.start")(function* (input: {
  readonly issuer: string;
  readonly name: string;
  readonly redirectUris: ReadonlyArray<string>;
  readonly returnUrl: string;
  readonly state: string;
}) {
  const body = yield* send(
    "start",
    HttpClientRequest.post(registrationsUrl(input.issuer)).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({
        name: input.name,
        redirectUris: input.redirectUris,
        returnUrl: input.returnUrl,
        state: input.state,
      }),
    ),
    201,
  );
  const started = yield* decodeStarted(body).pipe(
    Effect.mapError((cause) => new RegistrationError({ stage: "start", cause })),
  );
  if (new URL(started.authorizeUrl).origin !== new URL(input.issuer).origin) {
    return yield* new RegistrationError({ stage: "start" });
  }
  return started;
});

/** The client J5 Connect made for this server, or that it refused the account that signed in. */
export const claim = Effect.fn("j5.identity.registration.claim")(function* (input: {
  readonly issuer: string;
  readonly id: string;
  readonly claimToken: string;
}) {
  const body = yield* send(
    "claim",
    HttpClientRequest.post(
      `${registrationsUrl(input.issuer)}/${encodeURIComponent(input.id)}/claim`,
    ).pipe(HttpClientRequest.acceptJson, HttpClientRequest.bearerToken(input.claimToken)),
    200,
  );
  return yield* decodeClaimed(body).pipe(
    Effect.mapError((cause) => new RegistrationError({ stage: "claim", httpStatus: 200, cause })),
  );
});
