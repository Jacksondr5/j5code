import type { WriterLevel } from "@t3tools/contracts/j5";

/**
 * How a person is named in the text an agent reads: on the author line of their messages, in the
 * platform's notes, and on a reply they send from the inbox.
 */

// Account names are stored as sent: brackets, line breaks and angle brackets (which would close
// the note) are stripped after compatibility folding, and an email keeps its local part (People
// and access AC79). Names that read alike here are one name to `heldNames`.
export const personNameInLine = (name: string) =>
  withoutEmails(name.normalize("NFKC").replace(/[[\]<>\s]+/g, " ")).trim();

/** Text with each email address cut to its local part. */
export const withoutEmails = (text: string) =>
  text.replace(/([^\s@,;:()<>"'[\]]+)@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+/gu, "$1");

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
