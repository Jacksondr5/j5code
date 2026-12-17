import { useAtomValue } from "@effect/atom-react";
import { connectHost } from "@t3tools/client-runtime/j5/accessRequests";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { AuthAccessReadScope, type EnvironmentId, type ProjectId } from "@t3tools/contracts";
import type {
  HeldPersonLevel,
  PeopleEntry,
  PeopleLink,
  PersonDevice,
  PersonLevel,
  PersonScope,
} from "@t3tools/contracts/j5";
import { levelReaches } from "@t3tools/contracts/j5";
import { useSearch } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  LogOutIcon,
  PenLineIcon,
  SearchIcon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";

import { ConnectionStatusDot } from "../../components/ConnectionStatusDot";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { ITEM_ROW_CLASSNAME } from "../../components/settings/itemRows";
import { SettingsPageContainer, SettingsSection } from "../../components/settings/settingsLayout";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { requestConfirmDialog } from "../../confirmDialog";
import { readPrimaryEnvironmentTarget } from "../../environments/primary/target";
import { useNowMinute } from "../../hooks/useNowMinute";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { useProject, useProjects, useThreadShell } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useConnectionAccess } from "./access";
import { PersonCard } from "./PersonCard";
import { PersonDetail } from "./PersonDetail";
import {
  deviceCeiling,
  deviceLabel,
  filterPeople,
  historyNote,
  levelLabel,
  levelsAt,
  makeLevelLabel,
  widenLabel,
  widenQuestion,
  linkInForce,
  raisesToWriting,
  heldPlaceLabel,
  heldPlaceVariables,
  minuteMs,
  removeLevelWarning,
  type HeldPlace,
  peopleServerState,
  removePersonWarning,
  rosterProjectIds,
  sameScope,
  showsAccess,
  type SummaryPart,
  summaryParts,
  threadsLabel,
  widenTargets,
} from "./people.logic";
import { IconAction } from "./IconAction";
import {
  OwnSignInBlock,
  PersonSignInBlock,
  SignInSection,
  signInSummaryLabel,
  useRemoveSignIn,
  WaitingSection,
} from "./IdentitySections";
import { identityQuery, ownSignInQuery } from "./identityManage";
import { AccessRowLine, LinkLine, WritingWarning } from "./ShareDialog";
import { useAccessRows } from "./scopeAccess";
import { openSharingDialog } from "./sharingDialogs";
import {
  failureToast,
  linksQuery,
  peopleQuery,
  readFailureMessage,
  refreshSharing,
  refusalMessage,
  sharingManage,
} from "./sharingManage";

const ROW_NOTE_CLASSNAME = `${ITEM_ROW_CLASSNAME} text-xs text-muted-foreground`;

/** Runs one change, says so plainly when the server refuses, and reads everything again. */
function changeRunner(environmentId: EnvironmentId) {
  return async (
    title: string,
    run: () => Promise<{ readonly _tag: string; readonly cause?: unknown }>,
  ) => {
    const result = await run();
    if (result._tag === "Failure") {
      toastManager.add(
        failureToast(result as Parameters<typeof refusalMessage>[0], environmentId, title),
      );
    }
    refreshSharing(environmentId);
    return result._tag === "Success";
  };
}

/**
 * Settings › People (People and access AC27, AC41, AC48 to AC51). For a server the person owns:
 * everyone on it with their levels and devices, the links in force, and Share… for the server or
 * a project. For a server they do not own: only their own row, from which they rename themselves
 * and leave what they hold. A picker chooses among the servers.
 */
export function PeoplePage() {
  const gt = useGT();
  const { environments, isReady } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [hasOwnServer] = useState(() => readPrimaryEnvironmentTarget() !== null);
  const asked = (useSearch({ strict: false }) as { readonly server?: string }).server;
  const [chosen, setChosen] = useState<EnvironmentId | null>(null);
  const environmentId =
    chosen ??
    environments.find((environment) => environment.environmentId === asked)?.environmentId ??
    (environments.some((environment) => environment.environmentId === primaryEnvironmentId)
      ? primaryEnvironmentId
      : (environments[0]?.environmentId ?? null));
  if (environmentId === null) {
    const none =
      peopleServerState({ catalogReady: isReady, listed: environments.length, hasOwnServer }) ===
      "none";
    return (
      <SettingsPageContainer width="wide">
        <SettingsSection title={gt("People", { $context: "title of the People settings page" })}>
          <p className={ROW_NOTE_CLASSNAME}>
            {none
              ? gt("Connect to a server to see who is on it.")
              : gt("Reading who is on this server…")}
          </p>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  const picker =
    environments.length > 1 ? (
      <Select value={environmentId} onValueChange={(next) => setChosen(next as EnvironmentId)}>
        <SelectTrigger size="xs" aria-label={gt("Server", { $context: "picks which server" })}>
          <SelectValue>
            {environments.find((environment) => environment.environmentId === environmentId)
              ?.label ?? gt("Server", { $context: "picks which server" })}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {environments.map((environment) => (
            <SelectItem
              hideIndicator
              key={environment.environmentId}
              value={environment.environmentId}
            >
              {environment.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    ) : null;
  return <ServerPeople key={environmentId} environmentId={environmentId} picker={picker} />;
}

function ServerPeople({
  environmentId,
  picker,
}: {
  readonly environmentId: EnvironmentId;
  readonly picker: React.ReactNode;
}) {
  const gt = useGT();
  const title = gt("People", { $context: "title of the People settings page" });
  const access = useConnectionAccess(environmentId);
  const canReadPeople = useEnvironmentScope(environmentId, AuthAccessReadScope);
  if (access === null) {
    return (
      <SettingsPageContainer width="wide">
        <SettingsSection title={title} titleAction={picker}>
          <p className={ROW_NOTE_CLASSNAME}>
            <T>Reading who you are on this server…</T>
          </p>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  if (access.kind !== "person") {
    return (
      <SettingsPageContainer width="wide">
        <SettingsSection title={title} titleAction={picker}>
          <p className={ROW_NOTE_CLASSNAME}>
            {access.kind === "unknown"
              ? gt("This server doesn't know whose device this is. Pair it again.")
              : gt("This connection is not a person's.")}
          </p>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  // An Owner whose device was paired without permission to see who has access gets their own
  // row, from which they still rename themselves and leave (AC48).
  return access.owner && canReadPeople ? (
    <OwnedServerPeople environmentId={environmentId} picker={picker} />
  ) : (
    <SettingsPageContainer width="wide">
      <SettingsSection title={title} titleAction={picker}>
        <OwnRow
          environmentId={environmentId}
          personId={access.personId}
          name={access.name}
          levels={access.levels}
          firstOwner={access.firstOwner}
        />
      </SettingsSection>
      <ProjectRosters environmentId={environmentId} levels={access.levels} />
    </SettingsPageContainer>
  );
}

function OwnedServerPeople({
  environmentId,
  picker,
}: {
  readonly environmentId: EnvironmentId;
  readonly picker: React.ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canManage = useAtomValue(sharingManage.setLevel.permissionAtom(environmentId));
  const people = useEnvironmentQuery(peopleQuery(environmentId));
  const links = useEnvironmentQuery(linksQuery(environmentId));
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- people join, leave and pair devices without this client, so each opening reads again.
  useEffect(() => refreshSharing(environmentId), [environmentId]);
  const nowMs = minuteMs(useNowMinute());
  const everyone = (people.data?.people ?? []).toSorted(byStanding);
  const shown = filterPeople(everyone, query, messages);
  const inForce = (links.data?.links ?? []).filter((link) => linkInForce(link, nowMs));
  // On a server joined to a J5 Connect, each person's row says who they sign in as; after it
  // leaves, that nobody has a sign-in (J5 Connect AC73).
  const identity = useEnvironmentQuery(identityQuery(environmentId)).data;
  const connect = identity?.connect ?? null;
  const signInShown = connect !== null || identity?.left === true;

  return (
    <SettingsPageContainer width="wide">
      <WaitingSection environmentId={environmentId} nowMs={nowMs} />
      <SettingsSection
        title={gt("People", { $context: "title of the People settings page" })}
        titleAction={
          <span className="flex items-center gap-2">
            {picker}
            {people.data === null ? null : (
              <span role="status" className="text-xs whitespace-nowrap text-muted-foreground">
                {query.trim()
                  ? gt("{shown} of {count, plural, one {{count} person} other {{count} people}}", {
                      shown: shown.length,
                      count: everyone.length,
                    })
                  : gt("{count, plural, one {{count} person} other {{count} people}}", {
                      count: everyone.length,
                    })}
              </span>
            )}
          </span>
        }
        headerAction={
          <Button
            size="xs"
            disabled={!canManage}
            onClick={() => openSharingDialog({ kind: "share", environmentId, scope: null })}
          >
            <UserPlusIcon className="size-3" />
            <T context="verb, opens the share dialog">Share…</T>
          </Button>
        }
      >
        <div className="flex items-center gap-2 px-3 py-3 sm:px-4">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
              ref={searchRef}
              type="search"
              size="sm"
              placeholder={gt("Search people")}
              aria-label={gt("Search people")}
              disabled={people.data === null}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                if (query.length > 0) setQuery("");
                else event.currentTarget.blur();
              }}
            />
          </InputGroup>
          {query.length > 0 ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
            >
              <T context="verb, clears the search">Clear</T>
            </Button>
          ) : null}
        </div>
        {people.data === null ? (
          <p className={ROW_NOTE_CLASSNAME}>
            {readFailureMessage(people, environmentId, messages) ??
              gt("Reading who is on this server…")}
          </p>
        ) : shown.length === 0 ? (
          <p className={ROW_NOTE_CLASSNAME}>
            {query.trim() ? gt("No people match your search.") : gt("No people on this server.")}
          </p>
        ) : (
          shown.map((person) => (
            <PersonRow
              key={person.personId}
              environmentId={environmentId}
              person={person}
              canManage={canManage}
              nowMs={nowMs}
              connect={connect}
              signInShown={signInShown}
            />
          ))
        )}
      </SettingsSection>

      <SettingsSection
        title={gt("Invitations", { $context: "section listing invitations to the server" })}
        titleAction={
          links.data === null ? null : (
            <span className="text-xs text-muted-foreground">
              {gt("{count} in force", {
                $context: "how many share links still work",
                count: inForce.length,
              })}
            </span>
          )
        }
      >
        {links.data === null ? (
          <p className={ROW_NOTE_CLASSNAME}>
            {readFailureMessage(links, environmentId, messages) ?? gt("Reading links…")}
          </p>
        ) : inForce.length === 0 ? (
          <p className={ROW_NOTE_CLASSNAME}>
            {connect === null ? (
              <T>No invitations. To invite people, this server needs to join a J5 Connect.</T>
            ) : (
              <T>No invitations in force. Share the server, a project or a thread to make one.</T>
            )}
          </p>
        ) : (
          <div className="py-1">
            {inForce.map((link) => (
              <LinkLine
                key={link.linkId}
                environmentId={environmentId}
                link={link}
                canManage={canManage}
                nowMs={nowMs}
                indent={false}
                label={<LinkOpens environmentId={environmentId} link={link} />}
              />
            ))}
          </div>
        )}
      </SettingsSection>

      <SignInSection
        environmentId={environmentId}
        people={people.data === null ? null : everyone}
      />
    </SettingsPageContainer>
  );
}

const RANK: Record<PersonLevel, number> = { owner: 0, collaborator: 1, viewer: 2 };
const highest = (person: PeopleEntry) =>
  Math.min(3, ...person.levels.map((held) => RANK[held.level]));
const byStanding = (left: PeopleEntry, right: PeopleEntry) =>
  Number(right.firstOwner) - Number(left.firstOwner) ||
  highest(left) - highest(right) ||
  (left.name ?? "").localeCompare(right.name ?? "");

/** What a link opens and who it is for, ahead of its own details, in the Links section. */
function LinkOpens({
  environmentId,
  link,
}: {
  readonly environmentId: EnvironmentId;
  readonly link: PeopleLink;
}) {
  const gt = useGT();
  const messages = useMessages();
  const place = useHeldPlace(environmentId, link.scope);
  const title = place === null ? null : heldPlaceLabel(place, messages);
  return (
    <>
      {link.use === "one" ? (
        <>
          {/* An invitation's label shows in quotes, so it never reads as a name. */}
          {link.label !== null
            ? gt("“{label}”", {
                label: link.label,
                $context: "an Owner's label on an invitation, in quotes",
              })
            : (link.personName ?? gt("One person", { $context: "who a link is for" }))}{" "}
          ·{" "}
        </>
      ) : null}
      {link.kind === "device" ? (
        <>{gt("another device", { $context: "what a link adds" })} · </>
      ) : title === null ? null : (
        <>{title} · </>
      )}
    </>
  );
}

/** Where a held scope is, by the title a person knows it by. */
function useHeldPlace(
  environmentId: EnvironmentId,
  scope: HeldPersonLevel["scope"] | null,
): HeldPlace | null {
  const thread = useThreadShell(
    scope?.kind === "thread" ? scopeThreadRef(environmentId, scope.threadId) : null,
  );
  const project = useProject(
    scope?.kind === "project" ? scopeProjectRef(environmentId, scope.projectId) : null,
  );
  if (scope === null) return null;
  if (scope.kind === "server") return { kind: "server" };
  if (scope.kind === "project") return { kind: "project", title: project?.title ?? null };
  return { kind: "thread", title: thread?.title ?? null };
}

/**
 * "Owner on whole server · no sign-in yet", "Collaborator on Live test repo · Viewer on 1 thread".
 * Clamped to two lines, so a narrow row stays short.
 */
function Summary({
  environmentId,
  levels,
  signIn = null,
  suspended = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly levels: ReadonlyArray<HeldPersonLevel>;
  /** The sign-in part, when it needs attention (admin design, section 4). */
  readonly signIn?: string | null;
  readonly suspended?: boolean;
}) {
  const parts = summaryParts(levels);
  return (
    <p className="line-clamp-2 text-xs leading-normal text-muted-foreground/80">
      {parts.length === 0 ? <T>Nothing shared yet</T> : null}
      {parts.map((part, index) => (
        // The parts are rebuilt whole from the levels on every change.
        // oxlint-disable-next-line react/no-array-index-key -- see above
        <SummaryItem key={index} environmentId={environmentId} part={part} first={index === 0} />
      ))}
      {signIn === null ? null : (
        <span className={suspended ? "text-destructive-foreground" : undefined}>
          {" · "}
          {signIn}
        </span>
      )}
    </p>
  );
}

function SummaryItem({
  environmentId,
  part,
  first,
}: {
  readonly environmentId: EnvironmentId;
  readonly part: SummaryPart;
  readonly first: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const project = useProject(
    part.kind === "project" ? scopeProjectRef(environmentId, part.projectId as ProjectId) : null,
  );
  const where =
    part.kind === "server"
      ? gt("whole server", { $context: "where a level is held" })
      : part.kind === "threads"
        ? threadsLabel(part.count, messages)
        : (project?.title ?? gt("a project that is no longer listed"));
  return (
    <span>
      {first ? null : " · "}
      {gt("{level} on {where}", {
        $context: "a level a person holds and where, like 'Collaborator on Acme build'",
        level: levelLabel(part.level, messages),
        where,
      })}
    </span>
  );
}

/**
 * One person on a server the asker owns. The first owner has no level control or removal (AC51).
 * The menu widens them to a project or the whole server at their highest level, or at a level the
 * Owner chooses when they hold none (AC35).
 */
function PersonRow({
  environmentId,
  person,
  canManage,
  nowMs,
  connect,
  signInShown,
}: {
  readonly environmentId: EnvironmentId;
  readonly person: PeopleEntry;
  readonly canManage: boolean;
  readonly nowMs: number;
  /** The J5 Connect the server joined; `null` for none, when the row has no Sign-in block. */
  readonly connect: { readonly issuer: string } | null;
  /** Whether the summary says who they sign in as: joined, or ever left (J5 Connect AC73). */
  readonly signInShown: boolean;
}) {
  const host = connect === null ? null : connectHost(connect.issuer);
  const gt = useGT();
  const messages = useMessages();
  const [expanded, setExpanded] = useState(false);
  const suspended = person.signIn?.suspendedAt != null;
  const change = changeRunner(environmentId);
  const removePerson = useAtomCommand(sharingManage.removePerson, { reportFailure: false });
  const setLevel = useAtomCommand(sharingManage.setLevel, { reportFailure: false });
  const name = person.name ?? gt("Someone without a name yet");
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.isScratch !== true,
  );
  const widen = widenTargets(
    person.levels,
    projects.map((project) => project.id),
  ).map((target) => ({
    level: target.level,
    projects: projects.filter((project) => target.projectIds.includes(project.id)),
  }));
  // A person with an account is named by it, and renamed only at its identity provider (AC59).
  const renamable = person.signIn === null;
  // A suspended person's Remove sign-in… is in their Sign-in, beside why they are suspended.
  const removableSignIn = connect !== null && person.signIn !== null && !suspended;
  const removeSignIn = useRemoveSignIn(environmentId, person);
  const hasActions = renamable || widen.length > 0 || removableSignIn || !person.firstOwner;

  /** `title` is the project's; `null` widens to the whole server. */
  const widenTo = async (level: PersonLevel, scope: PersonScope, title: string | null) => {
    const held = person.levels.find((entry) => sameScope(entry.scope, scope))?.level ?? null;
    const question = widenQuestion(level, person.name, title, m);
    const confirmed = await requestConfirmDialog(question, undefined, {
      content: (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">{historyNote(scope, m)}</p>
          {raisesToWriting(held, level) ? (
            <WritingWarning name={person.name} change="raise" />
          ) : null}
        </div>
      ),
      confirmLabel: makeLevelLabel(level, m),
    });
    if (confirmed !== true) return;
    await change(m(msg("Could not change the level")), () =>
      setLevel({ environmentId, input: { personId: person.personId, scope, level } }),
    );
  };

  const remove = async () => {
    const confirmed = await requestConfirmDialog(
      removePersonWarning(person.name, m),
      { variant: "destructive" },
      { confirmLabel: m(msg("Remove person")) },
    );
    if (confirmed !== true) return;
    await change(m(msg("Could not remove {name}", { name })), () =>
      removePerson({ environmentId, input: { personId: person.personId } }),
    );
  };

  return (
    <div className={`@container/person ${ITEM_ROW_CLASSNAME} transition-colors hover:bg-muted/20`}>
      <div className="flex items-start gap-2.5">
        <span className={suspended ? "opacity-50" : undefined}>
          <PersonCard
            personId={person.personId}
            name={person.name}
            label={name}
            email={person.signIn?.email}
            size="md"
          />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex min-h-5 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <h3 className="min-w-0 text-sm font-medium [overflow-wrap:anywhere] text-foreground">
              {name}
            </h3>
            {suspended ? (
              <Badge variant="destructive" size="sm">
                <T context="badge, a person whose account couldn't be confirmed">suspended</T>
              </Badge>
            ) : null}
            {person.you ? (
              <Badge variant="outline" size="sm">
                <T context="badge, marks the signed-in person">you</T>
              </Badge>
            ) : null}
            {person.firstOwner ? (
              <Badge variant="outline" size="sm">
                <T context="badge, the person who set up the server">first owner</T>
              </Badge>
            ) : null}
          </div>
          <Summary
            environmentId={environmentId}
            levels={person.levels}
            signIn={
              signInShown
                ? signInSummaryLabel(
                    connect === null ? null : person.signIn,
                    messages,
                    connect !== null,
                  )
                : null
            }
            suspended={suspended}
          />
        </div>
        <span className="flex h-7 shrink-0 items-center gap-1">
          {!hasActions ? null : (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt("More actions for {name}", { name })}
                  />
                }
              >
                <EllipsisIcon className="size-3.5" />
              </MenuTrigger>
              <MenuPopup align="end">
                {!renamable ? null : (
                  <MenuItem
                    disabled={!canManage && !person.you}
                    onClick={() =>
                      openSharingDialog({
                        kind: "rename",
                        environmentId,
                        person: { personId: person.personId, name: person.name, you: person.you },
                      })
                    }
                  >
                    <T context="verb, renames the person">Rename…</T>
                  </MenuItem>
                )}
                {widen.length > 0 && connect === null ? (
                  <>
                    {renamable ? <MenuSeparator /> : null}
                    {/* Only a server joined to a J5 Connect shares (People and access AC34). */}
                    <MenuItem disabled>
                      <T>Join a J5 Connect to give access</T>
                    </MenuItem>
                  </>
                ) : null}
                {(connect === null ? [] : widen).map((target, index) => (
                  <Fragment key={target.level}>
                    {renamable || index > 0 ? <MenuSeparator /> : null}
                    {target.level === "owner" ? null : (
                      <MenuSub>
                        <MenuSubTrigger disabled={!canManage || target.projects.length === 0}>
                          {widenLabel(target.level, "project", messages)}
                        </MenuSubTrigger>
                        <MenuSubPopup>
                          {target.projects.map((project) => (
                            <MenuItem
                              key={project.id}
                              onClick={() =>
                                void widenTo(
                                  target.level,
                                  { kind: "project", projectId: project.id },
                                  project.title,
                                )
                              }
                            >
                              <ProjectFavicon project={project} />
                              {project.title}
                            </MenuItem>
                          ))}
                        </MenuSubPopup>
                      </MenuSub>
                    )}
                    <MenuItem
                      disabled={!canManage}
                      onClick={() => void widenTo(target.level, { kind: "server" }, null)}
                    >
                      {widenLabel(target.level, "server", messages)}
                    </MenuItem>
                  </Fragment>
                ))}
                {!removableSignIn ? null : (
                  <>
                    {renamable || widen.length > 0 ? <MenuSeparator /> : null}
                    <MenuItem disabled={!canManage} onClick={() => void removeSignIn()}>
                      <T context="verb, opens the dialog that removes a sign-in">Remove sign-in…</T>
                    </MenuItem>
                  </>
                )}
                {person.firstOwner ? null : (
                  <>
                    {renamable || widen.length > 0 || removableSignIn ? <MenuSeparator /> : null}
                    <MenuItem
                      variant="destructive"
                      disabled={!canManage}
                      onClick={() => void remove()}
                    >
                      <T context="verb, removes the person from the server">Remove…</T>
                    </MenuItem>
                  </>
                )}
              </MenuPopup>
            </Menu>
          )}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? gt("Hide details for {name}", { name })
                : gt("Show details for {name}", { name })
            }
            onClick={() => setExpanded((open) => !open)}
          >
            <ChevronDownIcon
              className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
            />
          </Button>
        </span>
      </div>
      {expanded ? (
        <div className="mt-3 flex flex-col gap-2 @min-[30rem]/person:ml-9.5">
          {showsAccess(person, canManage) ? (
            <PersonDetail
              label={<T context="heading over the places a person can reach">Access</T>}
            >
              {person.levels.map((held) => (
                <HeldLevelLine
                  key={JSON.stringify(held.scope)}
                  environmentId={environmentId}
                  person={person}
                  held={held}
                  canManage={canManage}
                  raises={connect !== null}
                />
              ))}
            </PersonDetail>
          ) : null}
          {host === null || connect === null ? null : (
            <PersonSignInBlock
              environmentId={environmentId}
              person={person}
              host={host}
              issuer={connect.issuer}
              nowMs={nowMs}
              canManage={canManage}
              onRemovePerson={person.firstOwner ? null : () => void remove()}
            />
          )}
          <PersonDetail label={<T>Devices</T>}>
            {person.devices.length === 0 ? (
              <p className="flex min-h-7 items-center text-xs text-muted-foreground">
                <T>No devices paired.</T>
              </p>
            ) : (
              person.devices.map((device) => (
                <DeviceLine
                  key={device.sessionId}
                  environmentId={environmentId}
                  device={device}
                  canManage={canManage}
                />
              ))
            )}
            {person.unusedLinks
              .filter((link) => linkInForce(link, nowMs))
              .map((link) => (
                <LinkLine
                  key={link.linkId}
                  environmentId={environmentId}
                  link={link}
                  canManage={canManage}
                  nowMs={nowMs}
                  indent={false}
                />
              ))}
          </PersonDetail>
        </div>
      ) : null}
    </div>
  );
}

/** One level a person holds, with its control and remove; the first owner's are fixed (AC51). */
function HeldLevelLine({
  environmentId,
  person,
  held,
  canManage,
  raises,
}: {
  readonly environmentId: EnvironmentId;
  readonly person: PeopleEntry;
  readonly held: HeldPersonLevel;
  readonly canManage: boolean;
  /** Whether the server gives more access: only one joined to a J5 Connect does (P&A AC34). */
  readonly raises: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const place = useHeldPlace(environmentId, held.scope)!;
  const title = heldPlaceLabel(place, messages);
  const placeValues = heldPlaceVariables(place);
  const project = useProject(
    held.scope.kind === "project" ? scopeProjectRef(environmentId, held.scope.projectId) : null,
  );
  const change = changeRunner(environmentId);
  const setLevel = useAtomCommand(sharingManage.setLevel, { reportFailure: false });
  const removeLevel = useAtomCommand(sharingManage.removeLevel, { reportFailure: false });
  const [pending, setPending] = useState<PersonLevel | null>(null);
  const controls = canManage && !person.firstOwner;

  const apply = async (level: PersonLevel) => {
    setPending(null);
    await change(m(msg("Could not change the level")), () =>
      setLevel({ environmentId, input: { personId: person.personId, scope: held.scope, level } }),
    );
  };
  const remove = async () => {
    const confirmed = await requestConfirmDialog(
      removeLevelWarning(person.name, place, m),
      { variant: "destructive" },
      { confirmLabel: m(msg("Remove", { $context: "verb, confirms taking a level away" })) },
    );
    if (confirmed !== true) return;
    await change(m(msg("Could not remove the level")), () =>
      removeLevel({ environmentId, input: { personId: person.personId, scope: held.scope } }),
    );
  };

  return (
    <div className="flex flex-col gap-2 py-0.5">
      {/* The title keeps a minimum width so a narrow row moves the controls to a second line. */}
      <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="flex min-w-28 flex-1 items-center gap-2">
          {project === null ? null : <ProjectFavicon project={project} />}
          <span className="min-w-0 [overflow-wrap:anywhere] text-foreground">{title}</span>
        </span>
        <span className="ms-auto flex shrink-0 items-center gap-2">
          {controls ? (
            <span className="flex items-center gap-1.5">
              <Select
                value={pending ?? held.level}
                onValueChange={(next) => {
                  const level = next as PersonLevel;
                  if (level === held.level) return;
                  if (raisesToWriting(held.level, level)) setPending(level);
                  else void apply(level);
                }}
              >
                <SelectTrigger
                  size="xs"
                  aria-label={gt(
                    "{where, select, server {Level on whole server} missingProject {Level on a project that is no longer listed} missingThread {Level on a thread that is no longer listed} other {Level on {title}}}",
                    placeValues,
                  )}
                >
                  <SelectValue>{levelLabel(pending ?? held.level, messages)}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {levelsAt(held.scope)
                    .filter((level) => raises || levelReaches(held.level, level))
                    .map((level) => (
                      <SelectItem hideIndicator key={level} value={level}>
                        {levelLabel(level, messages)}
                      </SelectItem>
                    ))}
                </SelectPopup>
              </Select>
              <IconAction
                label={
                  person.name === null
                    ? gt(
                        "{where, select, server {Take whole server away from this person} missingProject {Take a project that is no longer listed away from this person} missingThread {Take a thread that is no longer listed away from this person} other {Take {title} away from this person}}",
                        placeValues,
                      )
                    : gt(
                        "{where, select, server {Take whole server away from {name}} missingProject {Take a project that is no longer listed away from {name}} missingThread {Take a thread that is no longer listed away from {name}} other {Take {title} away from {name}}}",
                        { ...placeValues, name: person.name },
                      )
                }
                onClick={() => void remove()}
              >
                <XIcon className="size-3.5" />
              </IconAction>
            </span>
          ) : (
            <span className="text-muted-foreground">{levelLabel(held.level, messages)}</span>
          )}
          {/* A person leaves what they hold, whatever their device may manage; the first owner
              leaves nothing (AC48, AC51). */}
          {person.you && !person.firstOwner ? (
            <Button
              size="xs"
              variant="ghost-destructive"
              onClick={() => openSharingDialog({ kind: "leave", environmentId, scope: held.scope })}
            >
              <LogOutIcon className="size-3" />
              <T context="verb, gives up a level the person holds">Leave</T>
            </Button>
          ) : null}
        </span>
      </div>
      {pending !== null ? (
        <div className="flex flex-col gap-2">
          <WritingWarning name={person.name} change="raise" />
          <div className="flex justify-end gap-2">
            <Button size="xs" variant="outline" onClick={() => setPending(null)}>
              <T>Cancel</T>
            </Button>
            <Button size="xs" onClick={() => void apply(pending)}>
              {makeLevelLabel(pending, messages)}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** One paired device, with the permissions it was paired with when it has a ceiling (AC18). */
function DeviceLine({
  environmentId,
  device,
  canManage,
}: {
  readonly environmentId: EnvironmentId;
  readonly device: PersonDevice;
  readonly canManage: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const change = changeRunner(environmentId);
  const revokeDevice = useAtomCommand(sharingManage.revokeDevice, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const ceiling = deviceCeiling(device, messages);
  return (
    <div className="flex min-h-7 items-center gap-2 text-xs">
      <ConnectionStatusDot
        tooltipText={
          device.connected
            ? gt("Connected", { $context: "a device's connection state" })
            : gt("Not connected", { $context: "a device's connection state" })
        }
        dotClassName={device.connected ? "bg-success" : "bg-muted-foreground/30"}
      />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="text-foreground">{deviceLabel(device, messages)}</span>
        {/* Each status keeps its "·", so a wrap never strands one at a line's end. */}
        {device.signedIn ? (
          <>
            {" "}
            <span className="whitespace-nowrap text-muted-foreground">
              {"· "}
              <T context="a device that got in by signing in through J5 Connect">signed in</T>
            </span>
          </>
        ) : null}
        {ceiling === null ? null : (
          <>
            {" "}
            <span className="whitespace-nowrap text-muted-foreground">
              {"· "}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="cursor-help underline decoration-border decoration-dotted underline-offset-2" />
                  }
                >
                  <T context="a device paired with fewer permissions">limited</T>
                </TooltipTrigger>
                <TooltipPopup side="top">
                  <T>
                    Paired with only: <Var>{ceiling.join(", ")}</Var>. It keeps only these, whatever
                    its person's level. Pair it again to change them.
                  </T>
                </TooltipPopup>
              </Tooltip>
            </span>
          </>
        )}
      </span>
      <span className="flex-1" />
      <IconAction
        label={gt("Revoke {device}", { device: deviceLabel(device, messages) })}
        tooltip={gt("Revoke", { $context: "verb, signs a paired device out" })}
        variant="ghost-destructive"
        disabled={!canManage || busy}
        onClick={() => {
          setBusy(true);
          void change(m(msg("Could not revoke the device")), () =>
            revokeDevice({ environmentId, input: { sessionId: device.sessionId } }),
          ).finally(() => setBusy(false));
        }}
      >
        <XIcon className="size-3.5" />
      </IconAction>
    </div>
  );
}

/**
 * The person's own row on a server they do not own (AC27, AC28): their name, what they hold, and
 * Leave on each level, with Rename. Their devices are an Owner's to see (AC26).
 */
function OwnRow({
  environmentId,
  personId,
  name,
  levels,
  firstOwner,
}: {
  readonly environmentId: EnvironmentId;
  readonly personId: string;
  readonly name: string | null;
  readonly levels: ReadonlyArray<HeldPersonLevel>;
  readonly firstOwner: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  // On a server joined to a J5 Connect, who they sign in as, and Add sign-in (J5 Connect AC50).
  const own = useEnvironmentQuery(ownSignInQuery(environmentId)).data ?? null;
  const host = own?.connect?.host ?? null;
  return (
    <div className={`@container/person ${ITEM_ROW_CLASSNAME}`}>
      <div className="flex items-start gap-2.5">
        <PersonCard
          personId={personId}
          name={name}
          label={name ?? gt("You have not given your name yet")}
          email={own?.account?.email}
          size="md"
        />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex min-h-5 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <h3 className="min-w-0 text-sm font-medium [overflow-wrap:anywhere] text-foreground">
              {name ?? gt("You have not given your name yet")}
            </h3>
            <Badge variant="outline" size="sm">
              <T context="badge, marks the signed-in person">you</T>
            </Badge>
          </div>
          <Summary
            environmentId={environmentId}
            levels={levels}
            signIn={
              own === null || (host === null && !own.left)
                ? null
                : signInSummaryLabel(
                    own.account === null
                      ? null
                      : {
                          ...own.account,
                          ...(own.signInNeededBy === undefined
                            ? {}
                            : { signInNeededBy: own.signInNeededBy }),
                        },
                    messages,
                    host !== null,
                  )
            }
          />
        </div>
        {/* Someone with an account is named by it, and renamed only at its identity provider (AC59). */}
        {own === null || own.account !== null ? null : (
          <IconAction
            label={gt("Rename yourself")}
            variant="ghost"
            onClick={() =>
              openSharingDialog({
                kind: "rename",
                environmentId,
                person: { personId, name, you: true },
              })
            }
          >
            <PenLineIcon className="size-3.5" />
          </IconAction>
        )}
      </div>
      {(levels.length > 0 && !firstOwner) || own?.connect != null ? (
        <div className="mt-3 flex flex-col gap-2 @min-[30rem]/person:ml-9.5">
          {levels.length > 0 && !firstOwner ? (
            <PersonDetail
              label={<T context="heading over the places a person can reach">Access</T>}
            >
              {levels.map((held) => (
                <OwnLevelLine
                  key={JSON.stringify(held.scope)}
                  environmentId={environmentId}
                  held={held}
                />
              ))}
            </PersonDetail>
          ) : null}
          {own?.connect != null ? (
            <OwnSignInBlock
              environmentId={environmentId}
              connect={own.connect}
              account={own.account}
              signInNeededBy={own.signInNeededBy}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function OwnLevelLine({
  environmentId,
  held,
}: {
  readonly environmentId: EnvironmentId;
  readonly held: HeldPersonLevel;
}) {
  const messages = useMessages();
  const title = heldPlaceLabel(useHeldPlace(environmentId, held.scope)!, messages);
  const project = useProject(
    held.scope.kind === "project" ? scopeProjectRef(environmentId, held.scope.projectId) : null,
  );
  return (
    <div className="flex min-h-7 items-center gap-2 text-xs">
      {project === null ? null : <ProjectFavicon project={project} />}
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-foreground">{title}</span>
      <span className="text-muted-foreground">{levelLabel(held.level, messages)}</span>
      <Button
        size="xs"
        variant="ghost-destructive"
        onClick={() => openSharingDialog({ kind: "leave", environmentId, scope: held.scope })}
      >
        <LogOutIcon className="size-3" />
        <T context="verb, gives up a level the person holds">Leave</T>
      </Button>
    </div>
  );
}

/**
 * Who reaches each project this person reaches, for someone who manages no access (AC26): the
 * names and levels the project's own list shows anyone in it. Changing them, links and devices
 * are an Owner's; a thread's people are shown on the thread.
 */
function ProjectRosters({
  environmentId,
  levels,
}: {
  readonly environmentId: EnvironmentId;
  readonly levels: ReadonlyArray<HeldPersonLevel>;
}) {
  const gt = useGT();
  const projects = useProjects();
  const listed = projects.filter(
    (project) => project.environmentId === environmentId && project.isScratch !== true,
  );
  const shown = new Set(
    rosterProjectIds(
      levels,
      listed.map((project) => project.id),
    ),
  );
  const rostered = listed.filter((project) => shown.has(project.id));
  if (rostered.length === 0) return null;
  return (
    <SettingsSection title={gt("Projects")}>
      {rostered.map((project) => (
        <ProjectRosterRow key={project.id} environmentId={environmentId} project={project} />
      ))}
    </SettingsSection>
  );
}

function ProjectRosterRow({
  environmentId,
  project,
}: {
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className="flex items-center gap-2.5">
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? gt("Hide who reaches {project}", { project: project.title })
              : gt("Show who reaches {project}", { project: project.title })
          }
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </Button>
        <ProjectFavicon project={project} />
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {project.title}
        </h3>
      </div>
      {expanded ? <ProjectRoster environmentId={environmentId} projectId={project.id} /> : null}
    </div>
  );
}

function ProjectRoster({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const scope = { kind: "project" as const, projectId };
  const { rows, error } = useAccessRows(environmentId, scope);
  const nowMs = minuteMs(useNowMinute());
  return (
    <div className="mt-2 ml-9.5 flex flex-col">
      {rows === null ? (
        <p className={ROW_NOTE_CLASSNAME}>{error ?? gt("Reading who reaches this project…")}</p>
      ) : (
        rows.map((row, index) => (
          <AccessRowLine
            // Someone who is not an Owner is told no ids.
            key={row.personId ?? index}
            environmentId={environmentId}
            scope={scope}
            row={row}
            canManage={false}
            unusedLinks={[]}
            nowMs={nowMs}
          />
        ))
      )}
    </div>
  );
}
