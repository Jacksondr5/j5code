import type { WriterLevel } from "@t3tools/contracts/j5";

/**
 * How a person is named in the text an agent reads: on the author line of their messages, in the
 * platform's notes, and on a reply they send from the inbox.
 */

// Account names are stored as sent: after `withoutEmails`, brackets, line breaks and angle
// brackets (which would close the note) become spaces. Names that read alike here are one name to
// `heldNames`.
export const personNameInLine = (name: string) =>
  withoutEmails(name)
    .replace(/[[\]<>\s]+/g, " ")
    .trim();

const EMAIL = /("[^"\n]*"|[^\s@,;:()<>"'[\]]+)@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+/gu;

/**
 * Text compatibility-normalised, so look-alikes such as a fullwidth `＠` fold first, with each email
 * address cut to its local part, unquoted (People and access AC79). Every agent-facing name goes
 * through it.
 */
export const withoutEmails = (text: string): string => {
  const cut = text
    .normalize("NFKC")
    .replace(EMAIL, (_, local: string) => (local.startsWith('"') ? local.slice(1, -1) : local));
  // An unquoted local part can itself be an address, as in `"a@b.example"@c.example`.
  return cut === text ? cut : withoutEmails(cut);
};

/**
 * How an author is named to the agent: `Priya (collaborator)`, or `an owner` with no name. A name
 * more than one person has held carries the person id, `Alex Kim (collaborator) (human:…)`, which
 * tells them apart (People and access AC78).
 */
export const authorLabel = (author: {
  readonly level: WriterLevel;
  readonly displayName: string | null;
  readonly personId?: string;
  readonly nameShared?: boolean;
}) => {
  const name = author.displayName === null ? "" : personNameInLine(author.displayName);
  if (name.length > 0) {
    return author.nameShared === true && author.personId !== undefined
      ? `${name} (${author.level}) (${author.personId})`
      : `${name} (${author.level})`;
  }
  return author.level === "owner" ? "an owner" : "a collaborator";
};

/**
 * Whether the first non-whitespace character is `/`. Upstream and providers read commands
 * (`/compact`, skills) from a message's start, so such a message goes on exactly as typed, with no
 * author's line or note, whoever sent it (AC5).
 */
export const beginsWithSlash = (text: string) => text.trimStart().startsWith("/");
