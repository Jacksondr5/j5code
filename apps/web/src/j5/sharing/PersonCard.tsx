import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ReactNode } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { PersonAvatar } from "./PersonAvatar";
import { useScopePeople } from "./scopeAccess";

const GAPS = { xs: "gap-1.5", sm: "gap-2", md: "gap-2.5" } as const;

/**
 * A person's avatar, and the name after it where the place draws one, which open their card on
 * hover or tap (People and access AC73, AC76): the avatar, the full name and their account's
 * verified email, so two people with one name are told apart.
 */
export function PersonCard({
  personId,
  name,
  label,
  email,
  size,
  children,
}: {
  readonly personId: string | null;
  readonly name: string | null;
  /** The name as the place shows it, or its stand-in for someone without one. */
  readonly label: string;
  /** Only an email the J5 Connect verified; `null` or absent for none. */
  readonly email: string | null | undefined;
  readonly size: keyof typeof GAPS;
  readonly children?: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={400}
        closeDelay={100}
        aria-label={children === undefined ? label : undefined}
        render={
          <button
            type="button"
            className={`flex min-w-0 items-center rounded-sm text-start outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${GAPS[size]}`}
          />
        }
      >
        <PersonAvatar personId={personId} name={name} size={size} />
        {children}
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" padding="compact" className="max-w-72">
        <div className="flex items-center gap-2.5" data-j5-person-card="">
          <PersonAvatar personId={personId} name={name} size="lg" />
          <div className="min-w-0">
            <p className="text-sm font-medium break-words text-foreground">{label}</p>
            {email == null ? null : (
              <p className="text-xs break-all text-muted-foreground">{email}</p>
            )}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/**
 * Someone who wrote to a thread through their Inbox: their card, with the email told to whoever
 * reaches the thread.
 */
export function InboxSenderCard({
  threadRef,
  personId,
  name,
  label,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly personId: string;
  readonly name: string | null;
  readonly label: string;
}) {
  const people = useScopePeople(
    threadRef?.environmentId ?? null,
    threadRef === null ? null : { kind: "thread", threadId: threadRef.threadId },
  );
  const email = people.data?.people.find((person) => person.personId === personId)?.email;
  return (
    <PersonCard personId={personId} name={name} label={label} email={email} size="xs">
      <span className="font-medium text-foreground">{label}</span>
    </PersonCard>
  );
}
