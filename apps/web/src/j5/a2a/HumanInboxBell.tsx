import { Link } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { InboxIcon } from "lucide-react";
import { useAtomValue } from "@effect/atom-react";
import { inboxBellPresentation, mergeOpenInboxCounts } from "@t3tools/client-runtime/j5/inbox";

import { useSidebar } from "../../components/ui/sidebar";
import { cn } from "../../lib/utils";
import { inboxBellCount } from "@t3tools/client-runtime/j5/crewInboxRequests";
import { useCrewRuntimeRequests } from "../crew/crewRuntimeRequestsClient";
import {
  crewRuntimeRequestSourcesAtom,
  inboxCountQueryAtom,
  inboxCountSourcesAtom,
  refreshJ5Sources,
} from "../state";
import {
  ownedAccessRequestsAtom,
  ownedAccessRequestsIncompleteAtom,
} from "../sharing/identityManage";
import { useSignInsNeededInbox } from "../sharing/SignInsNeededSection";
import { useSuspensionInbox } from "../sharing/SuspendedPeopleSection";
import { createVisibleRefreshHook } from "../useVisibleRefresh";

const useCountRefresh = createVisibleRefreshHook(() => {
  void refreshJ5Sources(inboxCountSourcesAtom, inboxCountQueryAtom);
});

export function HumanInboxBell({ onBackdrop }: { readonly onBackdrop: boolean }) {
  const messages = useMessages();
  const { isMobile, setOpenMobile } = useSidebar();
  // Mounts the Crew request reads and refreshes them on focus; the count reads their sources.
  useCrewRuntimeRequests();
  const asks = inboxBellCount(
    mergeOpenInboxCounts(useAtomValue(inboxCountSourcesAtom)),
    useAtomValue(crewRuntimeRequestSourcesAtom),
  );
  // Counted here so the mobile app doesn't (Inbox AC27, AC29), and read again when people change:
  // each account waiting to be let in to a server this person owns, and one item for each server
  // with anyone suspended or needing to sign in again, and the reader's own sign-in ending.
  const waiting = useAtomValue(ownedAccessRequestsAtom).reduce(
    (sum, entry) => sum + entry.requests.length,
    0,
  );
  const suspensions = useSuspensionInbox();
  const signInsNeeded = useSignInsNeededInbox();
  const requestsIncomplete = useAtomValue(ownedAccessRequestsIncompleteAtom);
  const added =
    waiting + suspensions.items.length + signInsNeeded.own.length + signInsNeeded.others.length;
  const bell = {
    count: added === 0 ? asks.count : (asks.count ?? 0) + added,
    incomplete:
      asks.incomplete || suspensions.incomplete || signInsNeeded.incomplete || requestsIncomplete,
  };
  useCountRefresh();

  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  const { badge, label } = inboxBellPresentation(bell, messages);
  return (
    <Link
      aria-label={label}
      className={cn(
        "relative z-10 flex size-7 shrink-0 items-center justify-center rounded-md outline-hidden transition-colors [-webkit-app-region:no-drag] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        onBackdrop
          ? "text-white/80 hover:bg-white/15 hover:text-white"
          : "text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground",
      )}
      onClick={closeMobileSidebar}
      title={label}
      to="/inbox"
    >
      <InboxIcon aria-hidden className="size-4" />
      {badge !== null ? (
        <span className="absolute -end-1 -top-1 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold leading-none text-primary-foreground tabular-nums ring-2 ring-sidebar">
          {badge}
        </span>
      ) : null}
    </Link>
  );
}
