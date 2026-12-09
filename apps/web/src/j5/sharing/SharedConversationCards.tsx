import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

import { PersonCard } from "./PersonCard";
import { isSettledPrompt } from "@t3tools/client-runtime/j5/shared-conversation";
import { isSharedNote, useAnySharedMessageAuthor, usePromptAnswer } from "./sharedTimeline";

/**
 * The note the platform gave the agent with a message (who can write, how to read the author's
 * line), drawn where upstream draws a person's message, as a notice that opens to its words. Its
 * words are the server's, and nothing here reads them. Everything else is `null` and stays
 * upstream's to draw.
 */
export function renderSharedConversationNote(props: {
  readonly message: { readonly text: string };
  readonly timestampLabel?: string | undefined;
}): ReactNode {
  if (!isSharedNote(props.message)) return null;
  return (
    <details className="text-xs text-muted-foreground" data-j5-shared-conversation="note">
      <summary className="cursor-pointer select-none">
        <T>The agent was given a note with the next message</T>
        {props.timestampLabel ? ` · ${props.timestampLabel}` : null}
      </summary>
      <p className="mt-1.5 border-l border-border pl-3 break-words whitespace-pre-wrap">
        {props.message.text}
      </p>
    </details>
  );
}

/**
 * The line above a message of a shared conversation. Above another person's: their initials and
 * name, and who edited it while it was queued; the level the agent is told is not drawn (AC16).
 * Above the reader's own, only who edited it, so no one finds words they did not type under
 * their name without being told.
 */
export function SharedMessageAuthorLine({
  threadRef,
  message,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly message: { readonly id: string };
}) {
  const gt = useGT();
  const author = useAnySharedMessageAuthor(threadRef, message);
  if (author === undefined) return null;
  if (author.you) {
    return author.editedBy === null ? null : (
      <p className="me-1 text-2xs text-muted-foreground/70" data-j5-shared-conversation="author">
        <T>
          Edited by <Var>{author.editedBy}</Var>
        </T>
      </p>
    );
  }
  const name = author.name ?? gt("Someone without a name");
  return (
    <p
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
      data-j5-shared-conversation="author"
    >
      <PersonCard
        personId={author.personId ?? null}
        name={author.name}
        label={name}
        email={author.email}
        size="xs"
      >
        <span className="font-medium text-foreground">{name}</span>
      </PersonCard>
      {author.editedBy === null ? null : (
        <span>
          <T>
            · edited by <Var>{author.editedBy}</Var>
          </T>
        </span>
      )}
    </p>
  );
}

/**
 * Who answered one of the agent's prompts, after the prompt's own line: "· answered by Priya". It
 * draws nothing for a prompt nobody is recorded as answering, which is every prompt of a thread
 * that is not shared, and nothing for a prompt still open (AC10).
 */
export function PromptAnsweredBy({
  threadRef,
  toolData,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly toolData: unknown;
}) {
  const answer = usePromptAnswer(threadRef, isSettledPrompt(toolData) ? toolData.requestId : null);
  if (answer === undefined) return null;
  return (
    <span className="shrink-0 text-muted-foreground" data-j5-shared-conversation="answered-by">
      {answer.you ? (
        <T>· answered by you</T>
      ) : answer.name === null ? (
        <T>· answered by someone</T>
      ) : (
        <T>
          · answered by <Var>{answer.name}</Var>
        </T>
      )}
    </span>
  );
}
