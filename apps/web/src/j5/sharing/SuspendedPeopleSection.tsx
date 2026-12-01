import { useAtomValue } from "@effect/atom-react";
import {
  confirmedDateLabel,
  mergeSuspensionSources,
  notConfirmedSinceLabel,
  removeSuspendedLabel,
  removeSuspendedWarning,
  suspendedPeopleCount,
  suspensionBody,
  suspensionTitle,
  type ScopedSuspension,
} from "@t3tools/client-runtime/j5/suspension";
import type * as DateTime from "effect/DateTime";
import { ChevronRightIcon } from "lucide-react";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { toastManager } from "../../components/ui/toast";
import { useAtomCommand } from "../../state/use-atom-command";
import { notifyHumanInboxChanged } from "../a2a/humanInboxRefresh";
import { removePersonWarning } from "./people.logic";
import { refusalMessage, refreshSharing, sharingManage } from "./sharingManage";
import { suspendedPeopleSourcesAtom } from "../state";

/** The Inbox's suspension items: one per server with anyone suspended (Inbox AC28). */
export function useSuspensionInbox() {
  const sources = useAtomValue(suspendedPeopleSourcesAtom);
  const items = mergeSuspensionSources(sources);
  return {
    items,
    people: suspendedPeopleCount(items),
    // Unknown only while a server is still being read: one from before suspension fails this
    // read for good, and the rest of its Inbox is still whole.
    incomplete: !sources.isReady || sources.sources.some((source) => source.status === "loading"),
  };
}

const unavailable = msg(
  "This environment is unavailable, or only an Owner of this server can remove people.",
);

function SuspensionItem({ item }: { readonly item: ScopedSuspension }) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const dateOf = (at: DateTime.Utc) => confirmedDateLabel(at, locale);
  const mayRemove = useAtomValue(sharingManage.removePerson.permissionAtom(item.environmentId));
  const removePerson = useAtomCommand(sharingManage.removePerson, { reportFailure: false });
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState(false);
  const several = item.people.length > 1;
  // One person left has no box to tick, so they are picked whatever was unticked before.
  const picked = several
    ? item.people.filter((person) => !unticked.has(person.personId))
    : item.people;
  const canRemove = item.sourceReady && item.connected && mayRemove;

  const remove = async () => {
    const [only] = picked;
    const warning =
      picked.length === 1 && only !== undefined
        ? removePersonWarning(only.personName, messages)
        : removeSuspendedWarning(picked.length, messages);
    const confirmed = await requestConfirmDialog(
      warning,
      { variant: "destructive" },
      {
        confirmLabel:
          picked.length === 1 ? messages(msg("Remove person")) : messages(msg("Remove people")),
      },
    );
    if (confirmed !== true) return;
    setPending(true);
    for (const person of picked) {
      const result = await removePerson({
        environmentId: item.environmentId,
        input: { personId: person.personId },
      });
      if (result._tag === "Failure") {
        toastManager.add({
          type: "error",
          title: gt("Could not remove {name}", {
            name: person.personName ?? gt("Someone without a name yet"),
          }),
          description: refusalMessage(result as Parameters<typeof refusalMessage>[0]),
        });
      }
    }
    refreshSharing(item.environmentId);
    notifyHumanInboxChanged(item.environmentId);
    setPending(false);
  };

  return (
    <li className="border-b border-border/70 last:border-b-0">
      <details className="group/details" open>
        <summary className="flex cursor-pointer list-none items-start gap-3 px-1 py-4 outline-hidden marker:hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:gap-4 [&::-webkit-details-marker]:hidden">
          <span className="mt-0.5 flex shrink-0">
            <Badge variant="secondary">
              <span className="uppercase tracking-wide">
                <T context="badge on an Inbox item that needs no answer, short for 'for your information'">
                  FYI
                </T>
              </span>
            </Badge>
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground/80">J5</span>
              <span aria-hidden>·</span>
              <span className="truncate">
                {item.connected
                  ? item.environmentLabel
                  : gt("{environment} (offline)", { environment: item.environmentLabel })}
              </span>
            </div>
            <h2 className="mt-1 break-words text-pretty text-base font-semibold leading-snug text-foreground">
              {suspensionTitle(item, messages)}
            </h2>
          </div>
          <ChevronRightIcon
            aria-hidden
            className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open/details:rotate-90"
          />
        </summary>
        <div className="border-t border-border/50 px-1 pb-5 pt-4">
          {suspensionBody(item, dateOf, messages).map((line) => (
            <p className="mb-2.5 text-sm text-foreground/85" key={line}>
              {line}
            </p>
          ))}
          {several ? (
            <ul className="divide-y divide-border/60 rounded-lg border border-border bg-card">
              {item.people.map((person) => {
                const name = person.personName ?? gt("Someone without a name yet");
                return (
                  <li key={person.personId}>
                    <label className="flex min-w-0 cursor-pointer items-start gap-3 px-3 py-2.5">
                      <span className="mt-0.5 flex shrink-0">
                        <Checkbox
                          aria-label={name}
                          checked={!unticked.has(person.personId)}
                          disabled={!canRemove || pending}
                          onCheckedChange={() =>
                            setUnticked((current) => {
                              const next = new Set(current);
                              if (!next.delete(person.personId)) next.add(person.personId);
                              return next;
                            })
                          }
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-medium">{name}</span>
                        <span className="block break-all text-xs text-muted-foreground">
                          {[person.email, notConfirmedSinceLabel(person, dateOf, messages)]
                            .filter((part) => part !== null)
                            .join(" · ")}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <div className="mt-3 flex justify-end">
            <Button
              disabled={!canRemove || pending || picked.length === 0}
              onClick={() => void remove()}
              size="sm"
              title={canRemove ? undefined : messages(unavailable)}
              type="button"
              variant="destructive"
            >
              {removeSuspendedLabel(item, picked.length, messages)}
            </Button>
          </div>
        </div>
      </details>
    </li>
  );
}

export function SuspendedPeopleSection({
  items,
}: {
  readonly items: ReadonlyArray<ScopedSuspension>;
}) {
  const gt = useGT();
  if (items.length === 0) return null;
  return (
    <ol aria-label={gt("People suspended")} className="divide-y divide-border/70">
      {items.map((item) => (
        <SuspensionItem item={item} key={item.environmentId} />
      ))}
    </ol>
  );
}
