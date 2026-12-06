import { type AccessRequest, SharingPersonName } from "@t3tools/contracts/j5";
import * as Schema from "effect/Schema";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

/**
 * Someone who signed in through J5 Connect with no invitation, waiting for an owner to let them
 * in or decline them (J5 Connect AC15, admin design section 3), as web and mobile show it.
 */

/** The J5 Connect's host, from the address the server joined it at. */
export const connectHost = (issuer: string) => new URL(issuer).host;

const emailName = (email: string | null) => {
  const local = email?.split("@")[0]?.trim() ?? "";
  return local === "" ? null : local;
};

/** The name a request is shown and let in by: the account's, else its email's local part. */
export const requestName = (request: AccessRequest) =>
  (request.name?.trim() || null) ?? emailName(request.email);

/** Whether the server takes `name` as a person's name, checked before it is sent. */
export const isPersonNameHere = Schema.is(SharingPersonName);

/** The Inbox item's title: "Grace Hopper is waiting to be let in to Test". */
export const accessRequestTitle = (
  input: { readonly name: string | null; readonly server: string },
  resolve: MFunctionType = mFallback,
) =>
  resolve(
    msg("{name} is waiting to be let in to {server}", {
      name: input.name ?? resolve(msg("Someone", { $context: "a waiting account with no name" })),
      server: input.server,
    }),
  );

/** The opened item's first line; the email only when the J5 Connect verified it. */
export const accessRequestSignedInThrough = (
  input: { readonly host: string; readonly email: string | null },
  resolve: MFunctionType = mFallback,
) =>
  input.email === null
    ? resolve(msg("Signed in through {host}.", { host: input.host }))
    : resolve(
        msg("Signed in through {host} as {email}.", { host: input.host, email: input.email }),
      );

/** Where's first choice: the whole server, the only place Owner is offered. */
export const allOfServerLabel = (server: string, resolve: MFunctionType = mFallback) =>
  resolve(msg("All of {server}", { server }));

/** The toast once someone is let in. */
export const letInToast = (name: string, resolve: MFunctionType = mFallback) =>
  resolve(msg("{name} is in.", { name }));

/** The toast once a request is declined, naming the account when there is one to name. */
export const declinedToast = (account: string | null, resolve: MFunctionType = mFallback) =>
  account === null
    ? resolve(msg("Declined the request."))
    : resolve(msg("Declined {account}.", { account }));
