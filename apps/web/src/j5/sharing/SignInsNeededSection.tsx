import { useAtomValue } from "@effect/atom-react";
import {
  accessEndsRowLabel,
  accessEndsTimeLabel,
  mergeSignInNeededSources,
  othersSignInNeededBody,
  othersSignInNeededTitle,
  ownSignInNeededBody,
  ownSignInNeededTitle,
  signInNeededPeopleCount,
  type OthersSignInNeeded,
  type OwnSignInNeeded,
} from "@t3tools/client-runtime/j5/signInsNeeded";
import { useNavigate } from "@tanstack/react-router";
import type * as DateTime from "effect/DateTime";
import { ChevronRightIcon } from "lucide-react";
import { T, useGT, useLocale, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { useNowMinute } from "../../hooks/useNowMinute";
import { signInsNeededSourcesAtom } from "../state";
import { SignInAgainButton } from "./IdentitySections";
import { minuteMs } from "./people.logic";

/**
 * The Inbox's items for accounts the J5 Connect stopped accepting (Inbox AC30 to AC33): the
 * reader's own on each server, and for an Owner everyone else's there.
 */
export function useSignInsNeededInbox() {
  const sources = useAtomValue(signInsNeededSourcesAtom);
  const { own, others } = mergeSignInNeededSources(sources);
  return {
    own,
    others,
    people: signInNeededPeopleCount(others),
    // Unknown only while a server is still being read: one from before this read fails it for
    // good, and the rest of its Inbox is still whole.
    incomplete: !sources.isReady || sources.sources.some((source) => source.status === "loading"),
  };
}

function useTimeOf() {
  const messages = useMessages();
  const locale = useLocale();
  const nowMs = minuteMs(useNowMinute());
  return (at: DateTime.Utc) => accessEndsTimeLabel(at, nowMs, messages, locale);
}

function J5Item({
  badge,
  environmentLabel,
  connected,
  title,
  children,
}: {
  readonly badge: "soon" | "fyi";
  readonly environmentLabel: string;
  readonly connected: boolean;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <li className="border-b border-border/70 last:border-b-0">
      <details className="group/details" open>
        <summary className="flex cursor-pointer list-none items-start gap-3 px-1 py-4 outline-hidden marker:hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:gap-4 [&::-webkit-details-marker]:hidden">
          <span className="mt-0.5 flex shrink-0">
            {badge === "soon" ? (
              <Badge variant="warning">
                <T context="urgency badge on an ask: an answer is wanted soon">Soon</T>
              </Badge>
            ) : (
              <Badge variant="secondary">
                <span className="uppercase tracking-wide">
                  <T context="badge on an Inbox item that needs no answer, short for 'for your information'">
                    FYI
                  </T>
                </span>
              </Badge>
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground/80">J5</span>
              <span aria-hidden>·</span>
              <span className="truncate">
                {connected
                  ? environmentLabel
                  : gt("{environment} (offline)", { environment: environmentLabel })}
              </span>
            </div>
            <h2 className="mt-1 break-words text-pretty text-base font-semibold leading-snug text-foreground">
              {title}
            </h2>
          </div>
          <ChevronRightIcon
            aria-hidden
            className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open/details:rotate-90"
          />
        </summary>
        <div className="border-t border-border/50 px-1 pb-5 pt-4">{children}</div>
      </details>
    </li>
  );
}

const Lines = ({ lines }: { readonly lines: ReadonlyArray<string> }) =>
  lines.map((line) => (
    <p className="mb-2.5 text-sm text-foreground/85" key={line}>
      {line}
    </p>
  ));

function OwnItem({ item }: { readonly item: OwnSignInNeeded }) {
  const messages = useMessages();
  const timeOf = useTimeOf();
  return (
    <J5Item
      badge="soon"
      environmentLabel={item.environmentLabel}
      connected={item.connected}
      title={ownSignInNeededTitle(item, messages)}
    >
      <Lines lines={ownSignInNeededBody(item, timeOf(item.accessEndsAt), messages)} />
      <div className="mt-3 flex justify-end text-sm">
        <SignInAgainButton
          environmentId={item.environmentId}
          connect={{ host: item.host, issuer: item.issuer }}
          size="sm"
        />
      </div>
    </J5Item>
  );
}

function OthersItem({ item }: { readonly item: OthersSignInNeeded }) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const timeOf = useTimeOf();
  return (
    <J5Item
      badge="fyi"
      environmentLabel={item.environmentLabel}
      connected={item.connected}
      title={othersSignInNeededTitle(item, messages)}
    >
      <Lines lines={othersSignInNeededBody(item, timeOf, messages)} />
      {item.people.length > 1 ? (
        <ul className="divide-y divide-border/60 rounded-lg border border-border bg-card">
          {item.people.map((person) => (
            <li className="px-3 py-2.5" key={person.personId}>
              <span className="block break-words text-sm font-medium">
                {person.personName ?? gt("Someone without a name yet")}
              </span>
              <span className="block break-all text-xs text-muted-foreground">
                {accessEndsRowLabel(person, timeOf(person.accessEndsAt), messages)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 flex justify-end">
        <Button
          onClick={() =>
            void navigate({ to: "/settings/people", search: { server: item.environmentId } })
          }
          size="sm"
          type="button"
          variant="outline"
        >
          <T context="verb, opens Settings › People for this server">Open People</T>
        </Button>
      </div>
    </J5Item>
  );
}

/** The reader's own items, wanted soon, so they go before the agents' questions. */
export function OwnSignInsNeededSection({
  items,
}: {
  readonly items: ReadonlyArray<OwnSignInNeeded>;
}) {
  if (items.length === 0) return null;
  return (
    <ol className="divide-y divide-border/70">
      {items.map((item) => (
        <OwnItem item={item} key={item.environmentId} />
      ))}
    </ol>
  );
}

/** An Owner's items, beside who is suspended. */
export function OthersSignInsNeededSection({
  items,
}: {
  readonly items: ReadonlyArray<OthersSignInNeeded>;
}) {
  if (items.length === 0) return null;
  return (
    <ol className="divide-y divide-border/70">
      {items.map((item) => (
        <OthersItem item={item} key={item.environmentId} />
      ))}
    </ol>
  );
}
