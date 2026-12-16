import { isPersonName } from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class PersonNameError extends Schema.TaggedError<PersonNameError>()("PersonNameError", {}) {
  override get message(): string {
    return "A name is one line of ordinary, visible characters, up to 80 of them, with no square or angle brackets and no level such as (owner) in parentheses.";
  }
}

/**
 * A name as it is stored: trimmed, and refused unless it is one a person may have. Every way of
 * naming someone checks it here, the offline build of a live-test home included.
 */
export const checkedPersonName = (name: string): Effect.Effect<string, PersonNameError> => {
  const trimmed = name.trim();
  return isPersonName(trimmed) ? Effect.succeed(trimmed) : Effect.fail(new PersonNameError({}));
};

/** A person with an account is named by it, and renamed at its identity provider (AC59). */
export class PersonNamedByAccountError extends Schema.TaggedError<PersonNamedByAccountError>()(
  "PersonNamedByAccountError",
  {},
) {
  override get message(): string {
    return "This person's name comes from their J5 Connect account. Change it there.";
  }
}

/**
 * The name an account gives its person (People and access AC55): its name, else its verified
 * email's local part, else its username, exactly as sent (AC69). `null` when it gives none.
 */
export const accountName = (account: {
  readonly name: string | null;
  readonly email: string | null;
  readonly username: string | null;
}): string | null => {
  const given = (value: string | null) => (value === null || value.trim() === "" ? null : value);
  const localPart = account.email?.replace(/@[^@]*$/u, "") ?? null;
  return given(account.name) ?? given(localPart) ?? given(account.username);
};

/**
 * A name folded for comparing, so that near-copies are one name: compatibility-normalised,
 * lower-cased, trimmed, with runs of whitespace made one space. "jackson", " Jackson ", "JACKSON"
 * and fullwidth letters fold alike; look-alike letters across scripts do not. The name itself is
 * stored and shown as typed.
 */
export const personNameKey = (name: string) =>
  name.normalize("NFKC").toLowerCase().normalize("NFKC").trim().replace(/\s+/gu, " ");
