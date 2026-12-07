import type { WriterLevel } from "@t3tools/contracts/j5";

/**
 * How a person is named in the text an agent reads: on the author line of their messages, in the
 * platform's notes, and on a reply they send from the inbox.
 */

// An account's name is stored as sent, brackets and line breaks included, so they are stripped
// here, after compatibility folding catches look-alikes; angle brackets go as well, since a name
// sits inside the platform's note, which a tag would close. Two names that read alike here are one
// name to `heldNames`, so the person id tells them apart.
export const personNameInLine = (name: string) =>
  name
    .normalize("NFKC")
    .replace(/[[\]<>\s]+/g, " ")
    .trim();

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
