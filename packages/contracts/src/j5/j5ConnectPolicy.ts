import * as Schema from "effect/Schema";

export const HttpUrl = Schema.String.check(
  Schema.makeFilter(
    (value) => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:";
      } catch {
        return false;
      }
    },
    { expected: "an http:// or https:// URL" },
  ),
);

/** The public J5 Connect's host; any other J5 Connect is a company's. */
export const PUBLIC_J5_CONNECT_HOST = "connect.j5.codes";

const LOOPBACK_HOSTS = new Set(["localhost", "[::1]"]);

/** HTTPS, or plain HTTP to this machine only: tokens and codes travel on these addresses. */
export const isSafeOidcUrl = (value: string) => {
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" &&
      (LOOPBACK_HOSTS.has(url.hostname) || /^127(\.\d{1,3}){3}$/.test(url.hostname))
    );
  } catch {
    return false;
  }
};

/**
 * The managed policy's `limits.j5Connect` (register D52): `"disabled"`, or the issuer URL of the
 * one company J5 Connect a server may join and managed clients on its machine may sign in to.
 */
export const ManagedJ5Connect = Schema.Union([
  Schema.Literal("disabled"),
  Schema.String.check(
    // Discovery appends to the issuer as written, so it must be a bare URL: no query, fragment
    // or surrounding space, which URL parsing would hide.
    Schema.makeFilter(
      (value: string) => isSafeOidcUrl(value) && value === value.trim() && !/[?#]/.test(value),
      { expected: 'an https:// issuer URL, or "disabled"' },
    ),
  ),
]);
export type ManagedJ5Connect = typeof ManagedJ5Connect.Type;

/** What a managed policy says about J5 Connect, for Settings (J5 Connect AC46 to AC48). */
export const J5ConnectPolicy = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("owner-chooses") }),
  Schema.Struct({ kind: Schema.Literal("locked"), issuer: Schema.String, host: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("disabled") }),
]);
export type J5ConnectPolicy = typeof J5ConnectPolicy.Type;

/** A policy document, or the part of one this reads; `undefined` means no policy. */
type PolicyDocument =
  | { readonly limits?: { readonly j5Connect?: ManagedJ5Connect | undefined } | undefined }
  | undefined;

export function j5ConnectPolicyOf(document: PolicyDocument): J5ConnectPolicy {
  const limit = document?.limits?.j5Connect;
  if (limit === undefined) return { kind: "owner-chooses" };
  if (limit === "disabled") return { kind: "disabled" };
  return { kind: "locked", issuer: limit, host: new URL(limit).host };
}

/** Whether a policy allows a J5 Connect, and if not, whether it names another or turns them off. */
export const J5ConnectVerdict = Schema.Literals(["allowed", "locked", "disabled"]);
export type J5ConnectVerdict = typeof J5ConnectVerdict.Type;

/**
 * Whether a server may join, or a managed client sign in to, the J5 Connect at `issuer`. Issuers
 * match exactly, as OIDC discovery holds the J5 Connect's own issuer to the one asked for.
 */
export function j5ConnectVerdict(document: PolicyDocument, issuer: string): J5ConnectVerdict {
  const policy = j5ConnectPolicyOf(document);
  if (policy.kind === "owner-chooses") return "allowed";
  if (policy.kind === "disabled") return "disabled";
  return policy.issuer === issuer ? "allowed" : "locked";
}

export const allowsJ5Connect = (document: PolicyDocument, issuer: string): boolean =>
  j5ConnectVerdict(document, issuer) === "allowed";
