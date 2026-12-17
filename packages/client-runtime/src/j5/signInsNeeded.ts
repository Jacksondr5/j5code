import type { EnvironmentId } from "@t3tools/contracts";
import type { SignInNeededPerson, SignInsNeeded } from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

import type { J5ReadSources } from "./readSources.ts";

/**
 * An account the J5 Connect stopped accepting needs a new sign-in before its person's access ends
 * (J5 Connect AC185, AC191). The person gets one Inbox item per server, and Owners one listing
 * everyone else there.
 */

interface ScopedServer {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly connected: boolean;
  readonly sourceReady: boolean;
  readonly host: string;
  readonly issuer: string;
}

/** The asker's own item on one server. */
export interface OwnSignInNeeded extends ScopedServer {
  readonly account: string | null;
  readonly accessEndsAt: DateTime.Utc;
  readonly firstOwner: boolean;
}

/** An Owner's item on one server: everyone else there who needs to sign in again. */
export interface OthersSignInNeeded extends ScopedServer {
  readonly people: ReadonlyArray<SignInNeededPerson>;
}

/** The servers with a sign-in needed, one item each, in the order the sources come. */
export function mergeSignInNeededSources(sources: J5ReadSources<SignInsNeeded>): {
  readonly own: ReadonlyArray<OwnSignInNeeded>;
  readonly others: ReadonlyArray<OthersSignInNeeded>;
} {
  const servers = sources.sources.flatMap((source) =>
    source.data === null || source.data.host === null || source.data.issuer === null
      ? []
      : [
          {
            data: source.data,
            server: {
              environmentId: source.environmentId,
              environmentLabel: source.environmentLabel,
              connected: source.connected,
              sourceReady: source.status === "ready",
              host: source.data.host,
              issuer: source.data.issuer,
            },
          },
        ],
  );
  return {
    own: servers.flatMap(({ data, server }) =>
      data.you === null ? [] : [{ ...server, ...data.you }],
    ),
    others: servers.flatMap(({ data, server }) =>
      data.people.length === 0 ? [] : [{ ...server, people: data.people }],
    ),
  };
}

/** How many people the Inbox's count line names as needing to sign in, across servers. */
export const signInNeededPeopleCount = (items: ReadonlyArray<OthersSignInNeeded>) =>
  items.reduce((total, item) => total + item.people.length, 0);

const nameOf = (person: SignInNeededPerson, resolve: MFunctionType) =>
  person.personName ?? resolve(msg("Someone without a name yet"));

/** "today at 3:58 PM" or "tomorrow at 3:58 PM", in the reader's language and time zone. */
export const accessEndsTimeLabel = (
  at: DateTime.Utc,
  nowMs: number,
  resolve: MFunctionType = mFallback,
  locale?: string,
) => {
  const date = DateTime.toDate(at);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(date);
  const zone = DateTime.zoneMakeLocal();
  const dayOf = (value: DateTime.Utc) =>
    DateTime.toEpochMillis(DateTime.startOf(DateTime.setZone(value, zone), "day"));
  // Rounded, as a day across a daylight-saving change is an hour off.
  const days = Math.round((dayOf(at) - dayOf(DateTime.makeUnsafe(nowMs))) / 86_400_000);
  if (days === 0) return resolve(msg("today at {time}", { time }));
  if (days === 1) return resolve(msg("tomorrow at {time}", { time }));
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
};

export const ownSignInNeededTitle = (item: OwnSignInNeeded, resolve: MFunctionType = mFallback) =>
  resolve(msg("Sign in again to keep using {server}", { server: item.environmentLabel }));

/** What the person's opened item says, given when their access ends as `time`. */
export const ownSignInNeededBody = (
  item: OwnSignInNeeded,
  time: string,
  resolve: MFunctionType = mFallback,
) => {
  const server = item.environmentLabel;
  return [
    item.account === null
      ? resolve(
          msg(
            "{host} has stopped accepting the sign-in {server} keeps for you. It's nothing you did, and signing in again fixes it.",
            { host: item.host, server },
          ),
        )
      : resolve(
          msg(
            "{host} has stopped accepting the sign-in {server} keeps for {account}. It's nothing you did, and signing in again fixes it.",
            { host: item.host, server, account: item.account },
          ),
        ),
    item.firstOwner
      ? resolve(
          msg(
            "You have until {time}. After that, your devices can't reach {server} until you sign in again. Devices on {server}'s own machine keep working.",
            { time, server },
          ),
        )
      : resolve(
          msg(
            "You have until {time}. After that, your devices can't reach {server} until you sign in again.",
            { time, server },
          ),
        ),
  ];
};

export const othersSignInNeededTitle = (
  item: OthersSignInNeeded,
  resolve: MFunctionType = mFallback,
) => {
  const [only] = item.people;
  return item.people.length === 1 && only !== undefined
    ? resolve(msg("{name} needs to sign in again", { name: nameOf(only, resolve) }))
    : resolve(
        msg(
          "{count, plural, one {{count} person needs to sign in again} other {{count} people need to sign in again}}",
          { count: item.people.length },
        ),
      );
};

/** What an Owner's opened item says; `timeOf` names when one person's access ends. */
export const othersSignInNeededBody = (
  item: OthersSignInNeeded,
  timeOf: (at: DateTime.Utc) => string,
  resolve: MFunctionType = mFallback,
) => {
  const server = item.environmentLabel;
  const [only] = item.people;
  if (item.people.length === 1 && only !== undefined) {
    const name = nameOf(only, resolve);
    return [
      resolve(
        msg(
          "{host} has stopped accepting the sign-in {server} keeps for {account}. {name} has been asked in their Inbox to sign in again.",
          { host: item.host, server, account: only.email ?? name, name },
        ),
      ),
      resolve(
        msg(
          "If {name} hasn't signed in again by {time}, they'll be suspended until they do. You don't need to do anything.",
          { name, time: timeOf(only.accessEndsAt) },
        ),
      ),
    ];
  }
  return [
    resolve(
      msg(
        "{host} has stopped accepting the sign-ins {server} keeps for these people. Each has been asked in their Inbox to sign in again. You don't need to do anything.",
        { host: item.host, server },
      ),
    ),
  ];
};

/** One row of the several-people list, beneath the person's name. */
export const accessEndsRowLabel = (
  person: SignInNeededPerson,
  time: string,
  resolve: MFunctionType = mFallback,
) => {
  const ends = resolve(msg("access ends {time}", { time }));
  return person.email === null ? ends : `${person.email} · ${ends}`;
};
