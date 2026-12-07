import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { PeopleEntry, PeopleLink, PersonLevel, PersonScope } from "@t3tools/contracts/j5";
import { isPersonName, levelReaches } from "@t3tools/contracts/j5";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon, CopyIcon, Link2Icon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { Alert, AlertDescription } from "../../components/ui/alert";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "../../components/ui/autocomplete";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useNowMinute } from "../../hooks/useNowMinute";
import { m } from "../../i18n/messages";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { IconAction } from "./IconAction";
import { LinkLifetimeRow } from "./LinkLifetimeRow";
import { PersonCard } from "./PersonCard";
import {
  accessRowView,
  type AccessRow,
  historyNote,
  levelLabel,
  levelsAt,
  makeLevelLabel,
  linkMeta,
  minuteMs,
  placeLinks,
  addingFor,
  raisesToWriting,
  sameScope,
  writingWarning,
} from "./people.logic";
import { type ScopeTitle, useAccessRows, useScopeTitle } from "./scopeAccess";
import {
  DEFAULT_LINK_LIFETIME,
  lifetimeLeft,
  type LinkLifetime,
  NAME_NOT_USABLE,
} from "./shareLink.logic";
import { ShareLinkPanel, useLinkAddress } from "./ShareLinkPanel";
import {
  linksQuery,
  peopleQuery,
  refreshSharing,
  refusalMessage,
  sharingManage,
} from "./sharingManage";
import { identityQuery } from "./identityManage";
import { WhatPicker } from "./WhatPicker";

type AddMode = "person" | "anyone";

/**
 * The one Share dialog, the same for a thread, a project and the whole server (People and access
 * AC34 to AC41): who already reaches the thing, with their levels and where each is held; the
 * links in force; and a form that makes a link, or gives someone already on the server more with
 * no link (AC35). Only an Owner's device opens it with controls; the server checks every change.
 */
export function ShareDialog({
  environmentId,
  scope: givenScope,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  /** `null` when opened from the People page: the dialog asks, the server or a project. */
  readonly scope: PersonScope | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [pickedScope, setPickedScope] = useState<PersonScope | null>(null);
  const scope = givenScope ?? pickedScope;
  const titles = useScopeTitle(environmentId, scope);
  const canManage = useAtomValue(sharingManage.createLink.permissionAtom(environmentId));
  const access = useAccessRows(environmentId, scope);
  const people = useEnvironmentQuery(canManage ? peopleQuery(environmentId) : null);
  const links = useEnvironmentQuery(canManage ? linksQuery(environmentId) : null);
  // A server joined to a J5 Connect makes invitations, used by signing in there.
  // Nothing is made until it is known which, so what was made is never described as the other.
  const identity = useEnvironmentQuery(canManage ? identityQuery(environmentId) : null);
  const connect = identity.data?.connect ?? null;
  const host = connect === null ? null : new URL(connect.issuer).host;
  const doorKnown = identity.data !== null ? true : identity.error;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- people join and links are used without this client, so each opening reads again.
  useEffect(() => refreshSharing(environmentId), [environmentId]);
  const nowMs = minuteMs(useNowMinute());
  const [made, setMade] = useState<PeopleLink | null>(null);

  const placed =
    scope === null
      ? null
      : placeLinks({
          links: links.data?.links ?? [],
          scope,
          listed: new Set(
            (access.rows ?? []).flatMap((row) => (row.personId === null ? [] : [row.personId])),
          ),
          nowMs,
        });
  const linkUnder = (personId: string | null) =>
    personId === null ? [] : (placed?.underPerson.get(personId) ?? []);
  const trailingLinks = placed?.after ?? [];

  if (made !== null && titles.title !== null) {
    return (
      <MadeLink
        environmentId={environmentId}
        link={made}
        host={host}
        scopeTitle={titles.title}
        nowMs={nowMs}
        onBack={() => setMade(null)}
        onClose={onClose}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              {titles.project === null ? null : <ProjectFavicon project={titles.project} />}
              <span className="min-w-0 truncate">
                {titles.title === null
                  ? gt("Share", { $context: "verb, title of the share dialog" })
                  : gt(
                      "{where, select, server {Share this server} project {Share A project that is no longer listed} thread {Share A thread that is no longer listed} other {Share {title}}}",
                      { ...titles.title },
                    )}
              </span>
            </span>
          </DialogTitle>
          {titles.detail === null ? null : <DialogDescription>{titles.detail}</DialogDescription>}
        </DialogHeader>
        <DialogPanel>
          {givenScope === null ? (
            <WhatPicker
              environmentId={environmentId}
              value={pickedScope}
              onChange={setPickedScope}
            />
          ) : null}
          {scope === null ? null : (
            <>
              <div className="overflow-hidden rounded-lg border border-border">
                <p className="bg-muted/40 px-2.5 pt-1.5 pb-0.5 text-2xs font-medium text-muted-foreground">
                  <T>Who has it</T>
                </p>
                {access.rows === null ? (
                  <p className="px-2.5 py-2 text-xs text-muted-foreground">
                    {access.error ?? gt("Reading who reaches it…")}
                  </p>
                ) : (
                  access.rows.map((row, index) => (
                    <AccessRowLine
                      // Someone who is not an Owner is told no ids.
                      key={row.personId ?? index}
                      environmentId={environmentId}
                      scope={scope}
                      row={row}
                      canManage={canManage}
                      unusedLinks={linkUnder(row.personId)}
                      nowMs={nowMs}
                    />
                  ))
                )}
                {trailingLinks.map((link) => (
                  <LinkLine
                    key={link.linkId}
                    environmentId={environmentId}
                    link={link}
                    canManage={canManage}
                    nowMs={nowMs}
                    indent={false}
                    // A link for one person who is not on the server yet names who it is for; an
                    // invitation shows its label in quotes, so it never reads as a name.
                    label={
                      link.use === "one" ? (
                        <>
                          {link.label !== null
                            ? gt("“{label}”", {
                                label: link.label,
                                $context: "an Owner's label on an invitation, in quotes",
                              })
                            : (link.personName ??
                              gt("One person", { $context: "who a link is for" }))}{" "}
                          ·{" "}
                        </>
                      ) : null
                    }
                  />
                ))}
              </div>
              {canManage ? (
                <AddForm
                  environmentId={environmentId}
                  scope={scope}
                  people={people.data?.people ?? []}
                  reachOf={(personId) =>
                    access.rows?.find((row) => row.personId === personId)?.level ?? null
                  }
                  onMade={setMade}
                  host={host}
                  doorKnown={doorKnown}
                  onShared={() => refreshSharing(environmentId)}
                />
              ) : null}
              <Alert>
                <AlertDescription>{historyNote(scope, messages)}</AlertDescription>
              </Alert>
            </>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={onClose}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * One person who reaches the thing. A level held here gets a control and a remove; one held
 * through a wider scope is shown with that scope and changed there (AC36). The first owner has
 * neither (AC51).
 */
export function AccessRowLine({
  environmentId,
  scope,
  row,
  canManage,
  unusedLinks,
  nowMs,
}: {
  readonly environmentId: EnvironmentId;
  readonly scope: PersonScope;
  readonly row: AccessRow;
  readonly canManage: boolean;
  readonly unusedLinks: ReadonlyArray<PeopleLink>;
  readonly nowMs: number;
}) {
  const setLevel = useAtomCommand(sharingManage.setLevel, { reportFailure: false });
  const removeLevel = useAtomCommand(sharingManage.removeLevel, { reportFailure: false });
  const gt = useGT();
  const messages = useMessages();
  const [pending, setPending] = useState<PersonLevel | null>(null);
  const [busy, setBusy] = useState(false);
  const name = row.name ?? gt("Someone without a name yet");
  const controls = canManage && row.personId !== null && row.here !== null && !row.firstOwner;
  const view = accessRowView(row, messages);

  const apply = async (level: PersonLevel) => {
    if (row.personId === null) return;
    setBusy(true);
    const result = await setLevel({
      environmentId,
      input: { personId: row.personId, scope, level },
    });
    setBusy(false);
    setPending(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: m(msg("Could not change the level")),
        description: refusalMessage(result, environmentId),
      });
    }
    refreshSharing(environmentId);
  };
  const choose = (level: PersonLevel) => {
    if (level === row.here) return;
    // Writing is said before it is given (AC35).
    if (raisesToWriting(row.here, level)) setPending(level);
    else void apply(level);
  };
  const remove = async () => {
    if (row.personId === null) return;
    setBusy(true);
    const result = await removeLevel({ environmentId, input: { personId: row.personId, scope } });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: m(msg("Could not remove {name}", { name })),
        description: refusalMessage(result, environmentId),
      });
    }
    refreshSharing(environmentId);
  };

  return (
    <div className="border-t border-border first-of-type:border-t-0">
      {/* In a narrow place, such as the thread's details panel, the level wraps under the name
          rather than squeezing it. */}
      <div className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1 text-sm">
        <span className="flex min-w-0 max-w-full items-center gap-2">
          <PersonCard
            personId={row.personId}
            name={row.name}
            label={name}
            email={row.email}
            size="sm"
          >
            <span className="min-w-0 truncate">{name}</span>
          </PersonCard>
          {row.you ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              <T context="marks the signed-in person in a list of people">· you</T>
            </span>
          ) : null}
          {row.firstOwner ? (
            <Badge variant="outline" size="sm">
              <T context="badge, the person who set up the server">first owner</T>
            </Badge>
          ) : null}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {/* The level the person reaches the thing with, and the wider scope that gives it. */}
          {!controls || view.hereIsOutranked ? (
            <span className="text-xs text-muted-foreground">{view.effective}</span>
          ) : null}
          {controls && row.here !== null ? (
            <>
              {view.hereIsOutranked ? (
                <span className="text-xs text-muted-foreground">
                  <T context="the level held on this thing itself, not a wider one">· here</T>
                </span>
              ) : null}
              <LevelSelect
                levels={levelsAt(scope)}
                value={pending ?? row.here}
                disabled={busy}
                label={
                  scope.kind === "thread"
                    ? gt("{name}'s level on this thread", { name })
                    : scope.kind === "project"
                      ? gt("{name}'s level on this project", { name })
                      : gt("{name}'s level on this server", { name })
                }
                onChange={choose}
              />
              <IconAction
                label={gt("Remove {name}", { name })}
                disabled={busy}
                onClick={() => void remove()}
              >
                <XIcon className="size-3.5" />
              </IconAction>
            </>
          ) : null}
        </span>
      </div>
      {pending !== null ? (
        <div className="flex flex-col gap-2 px-2.5 pb-2.5">
          <WritingWarning name={row.name} change="raise" />
          <div className="flex justify-end gap-2">
            <Button size="xs" variant="outline" disabled={busy} onClick={() => setPending(null)}>
              <T>Cancel</T>
            </Button>
            <Button size="xs" disabled={busy} onClick={() => void apply(pending)}>
              {makeLevelLabel(pending, messages)}
            </Button>
          </div>
        </div>
      ) : null}
      {unusedLinks.map((link) => (
        <LinkLine
          key={link.linkId}
          environmentId={environmentId}
          link={link}
          canManage={canManage}
          nowMs={nowMs}
          indent
        />
      ))}
    </div>
  );
}

function LevelSelect({
  levels,
  value,
  disabled,
  label,
  onChange,
}: {
  readonly levels: ReadonlyArray<PersonLevel>;
  readonly value: PersonLevel;
  readonly disabled: boolean;
  readonly label: string;
  readonly onChange: (level: PersonLevel) => void;
}) {
  const messages = useMessages();
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(next as PersonLevel)}
    >
      <SelectTrigger size="xs" aria-label={label}>
        <SelectValue>{levelLabel(value, messages)}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {levels.map((level) => (
          <SelectItem hideIndicator key={level} value={level}>
            {levelLabel(level, messages)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** The statement of AC37, before anyone is given writing. */
export function WritingWarning({
  name,
  change,
}: {
  readonly name: string | null;
  readonly change: "invite" | "raise";
}) {
  const messages = useMessages();
  const { lead, rest } = writingWarning(name, change, messages);
  return (
    <Alert variant="warning">
      <AlertDescription>
        <p>
          <strong className="font-semibold">{lead}</strong> {rest}
        </p>
      </AlertDescription>
    </Alert>
  );
}

/** A link in force, with Copy and Revoke until it expires, is revoked or is used (AC41). */
export function LinkLine({
  environmentId,
  link,
  canManage,
  nowMs,
  indent,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly link: PeopleLink;
  readonly canManage: boolean;
  readonly nowMs: number;
  readonly indent: boolean;
  /** What the line says before the link's own details; the People page names what it opens. */
  readonly label?: React.ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const addressFor = useLinkAddress(environmentId);
  const copyLabel = link.signIn ? gt("Copy invitation") : gt("Copy link");
  const revokeLink = useAtomCommand(sharingManage.revokeLink, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget("link"),
    onCopy: () =>
      toastManager.add({
        type: "success",
        title: link.signIn ? m(msg("Invitation copied")) : m(msg("Link copied")),
      }),
    onError: (error) =>
      toastManager.add({
        type: "error",
        title: m(msg("Could not copy")),
        description: error.message,
      }),
  });
  if (lifetimeLeft(link.expiresAt.epochMilliseconds, nowMs) === null) return null;
  const address = addressFor(link.token);
  const revoke = async () => {
    setBusy(true);
    const result = await revokeLink({ environmentId, input: { linkId: link.linkId } });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: link.signIn
          ? m(msg("Could not revoke the invitation"))
          : m(msg("Could not revoke the link")),
        description: refusalMessage(result, environmentId),
      });
    }
    refreshSharing(environmentId);
  };
  return (
    <div
      className={`flex min-h-8 items-center gap-2 border-t border-border px-2.5 text-xs text-muted-foreground ${indent ? "pl-9" : ""}`}
    >
      <Link2Icon className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        {label}
        {linkMeta(link, nowMs, messages)}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <IconAction
          label={copyLabel}
          tooltip={
            isCopied ? gt("Copied", { $context: "tooltip after the link was copied" }) : copyLabel
          }
          disabled={address === null}
          onClick={() => (address === null ? undefined : copyToClipboard(address, undefined))}
        >
          {isCopied ? (
            <CheckIcon className="size-3.5 text-success" />
          ) : (
            <CopyIcon className="size-3.5" />
          )}
        </IconAction>
        <Button
          size="xs"
          variant="destructive-outline"
          disabled={!canManage || busy}
          onClick={() => void revoke()}
        >
          {busy ? gt("Revoking…") : gt("Revoke", { $context: "verb, revokes a share link" })}
        </Button>
      </span>
    </div>
  );
}

/**
 * Bringing someone in (AC31, AC35, AC40). "Add a person" makes a link for one, or on a joined
 * server an invitation. On a server that makes links, for someone already on it, it gives them the
 * level here with no link when that is more than they reach it with, and otherwise makes a link
 * that pairs one more device as them. "Anyone with the link" makes a link for many, at Viewer.
 */
function AddForm({
  environmentId,
  scope,
  people,
  reachOf,
  onMade,
  onShared,
  host,
  doorKnown,
}: {
  readonly environmentId: EnvironmentId;
  readonly scope: PersonScope;
  readonly people: ReadonlyArray<PeopleEntry>;
  /** The level someone already reaches the thing with, from anywhere; `null` for none. */
  readonly reachOf: (personId: string) => PersonLevel | null;
  readonly onMade: (link: PeopleLink) => void;
  readonly onShared: () => void;
  /** The J5 Connect a joined server's invitations are used at; `null` for a server that makes links. */
  readonly host: string | null;
  /**
   * Whether it is known if the server is joined: `true`, `null` while reading, or why it couldn't
   * be read.
   */
  readonly doorKnown: true | string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const createLink = useAtomCommand(sharingManage.createLink, { reportFailure: false });
  const setLevel = useAtomCommand(sharingManage.setLevel, { reportFailure: false });
  const [mode, setMode] = useState<AddMode>("person");
  const [name, setName] = useState("");
  const [level, setLevelChoice] = useState<PersonLevel>("viewer");
  const [lifetime, setLifetime] = useState<LinkLifetime>(DEFAULT_LINK_LIFETIME);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { existing, matches } =
    mode === "person" ? addingFor(people, name, host !== null) : { existing: null, matches: [] };
  const typed = name.trim();
  const heldHere = existing?.levels.find((held) => sameScope(held.scope, scope))?.level ?? null;
  // Someone who already reaches the thing at this level gains nothing; the link adds a device.
  const addsDevice = existing !== null && levelReaches(reachOf(existing.personId), level);
  const raises = existing !== null && !addsDevice;
  // On a joined server, "Add a person" always makes an invitation.
  const inviting = host !== null;
  const warn =
    mode === "person" && !addsDevice && raisesToWriting(existing === null ? null : heldHere, level);

  const share = async () => {
    if (existing !== null && raises) {
      const result = await setLevel({
        environmentId,
        input: { personId: existing.personId, scope, level },
      });
      if (result._tag === "Failure") {
        setError(refusalMessage(result, environmentId));
        return;
      }
      setName("");
      onShared();
      return;
    }
    // An invitation's label is optional; a link's name isn't.
    if (mode === "person" && (typed !== "" || !inviting) && !isPersonName(typed)) {
      setError(m(NAME_NOT_USABLE));
      return;
    }
    const result = await createLink({
      environmentId,
      input:
        existing !== null
          ? { kind: "device", personId: existing.personId, lifetime }
          : mode === "anyone"
            ? {
                kind: "invite",
                scope,
                level: "viewer",
                use: "many",
                name: null,
                lifetime,
                ...(inviting ? { signIn: true as const } : {}),
              }
            : {
                kind: "invite",
                scope,
                level,
                use: "one",
                ...(typed === "" ? {} : { name: typed }),
                lifetime,
                ...(inviting ? { signIn: true as const } : {}),
              },
    });
    if (result._tag === "Failure") {
      setError(
        inviting
          ? m(
              msg("The invitation could not be made. {reason}", {
                reason: refusalMessage(result, environmentId),
              }),
            )
          : m(
              msg("The link could not be made. {reason}", {
                reason: refusalMessage(result, environmentId),
              }),
            ),
      );
      return;
    }
    onShared();
    onMade(result.value);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    await share();
    setBusy(false);
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-3">
      <ToggleGroup
        aria-label={gt("Who the link is for")}
        value={[mode]}
        onValueChange={(next) => {
          const value = next[0];
          if (value === "person" || value === "anyone") setMode(value);
          setError(null);
        }}
      >
        <Toggle value="person">
          <T>Add a person</T>
        </Toggle>
        <Toggle value="anyone">
          <T>Anyone with the link</T>
        </Toggle>
      </ToggleGroup>
      {mode === "person" ? (
        <>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-foreground">
              {host === null ? (
                <T context="a person's name">Name</T>
              ) : (
                <T context="an invitation's optional label">Who it's for (optional)</T>
              )}
            </span>
            {/* A label never picks a person, so it offers no one (People and access AC53). */}
            {inviting ? (
              <Input
                disabled={busy}
                maxLength={80}
                nativeInput
                placeholder={gt("A reminder of who it's for")}
                value={name}
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setError(null);
                }}
              />
            ) : (
              <Autocomplete
                items={matches}
                itemToStringValue={(person: PeopleEntry) => person.name ?? ""}
                mode="none"
                value={name}
                onValueChange={(value) => {
                  setName(value);
                  setError(null);
                }}
              >
                <AutocompleteInput
                  placeholder={gt("Their name on this server")}
                  disabled={busy}
                  maxLength={80}
                  required
                />
                {matches.length > 0 ? (
                  <AutocompletePopup>
                    <AutocompleteList>
                      {matches.map((person) => (
                        <AutocompleteItem key={person.personId} value={person}>
                          <span className="min-w-0 truncate">{person.name}</span>
                          <span className="text-xs text-muted-foreground">
                            <T>Already on this server</T>
                          </span>
                        </AutocompleteItem>
                      ))}
                    </AutocompleteList>
                  </AutocompletePopup>
                ) : null}
              </Autocomplete>
            )}
          </label>
          {inviting ? (
            <p className="text-xs text-muted-foreground">
              <T>
                A label is only a reminder for owners. The person you invite never sees it, and
                their name comes from their account.
              </T>
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-foreground">
              <T context="access level a person gets">Level</T>
            </p>
            <div className="w-36 shrink-0">
              <LevelSelect
                levels={levelsAt(scope)}
                value={level}
                disabled={busy}
                label={gt("Level", { $context: "access level a person gets" })}
                onChange={setLevelChoice}
              />
            </div>
          </div>
          {raises ? (
            <p className="text-xs text-muted-foreground">
              <T>
                <Var>{existing.name}</Var> is already on this server, so no link is needed.
              </T>
            </p>
          ) : (
            <LinkLifetimeRow
              value={lifetime}
              onChange={setLifetime}
              helper={
                addsDevice
                  ? gt("{name} already reaches this. The link pairs one more device as them.", {
                      name: existing.name,
                    })
                  : host === null
                    ? gt("One use, one device.")
                    : gt("One person, on any of their devices.")
              }
              disabled={busy}
              invitation={inviting}
            />
          )}
          {warn ? (
            <WritingWarning
              // An invitation's label names no one (People and access AC53).
              name={existing?.name ?? (inviting || typed === "" ? null : typed)}
              change={raises ? "raise" : "invite"}
            />
          ) : null}
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-foreground">
              <T context="access level a person gets">Level</T>
            </p>
            <p className="text-xs text-muted-foreground">{levelLabel("viewer", messages)}</p>
          </div>
          <LinkLifetimeRow
            value={lifetime}
            onChange={setLifetime}
            helper={
              host === null
                ? gt("Anyone who opens it joins; nobody new after that.")
                : gt("Anyone who opens it signs in to join. Nobody new can join after it ends.")
            }
            invitation={host !== null}
            disabled={busy}
          />
        </>
      )}
      {error === null ? null : <p className="text-xs text-destructive">{error}</p>}
      {typeof doorKnown === "string" ? (
        <p className="text-xs text-destructive">{doorKnown}</p>
      ) : null}
      <div className="flex justify-end">
        <Button
          size="sm"
          // A link for one person names who it is for, so the links in force say so; an
          // invitation's label is optional.
          disabled={busy || doorKnown !== true || (mode === "person" && typed === "" && !inviting)}
          onClick={() => void submit()}
        >
          {raises
            ? busy
              ? gt("Sharing…")
              : gt("Share", { $context: "verb, gives someone the level with no link" })
            : inviting
              ? busy
                ? gt("Making invitation…")
                : gt("Make invitation")
              : busy
                ? gt("Making link…")
                : gt("Make link")}
        </Button>
      </div>
    </div>
  );
}

/** The link just made, with its route, address and code to send (design §1, "After Make link"). */
function MadeLink({
  environmentId,
  link,
  scopeTitle,
  nowMs,
  onBack,
  onClose,
  host,
}: {
  readonly environmentId: EnvironmentId;
  readonly link: PeopleLink;
  readonly scopeTitle: ScopeTitle;
  readonly nowMs: number;
  readonly host: string | null;
  readonly onBack: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const lifetime = lifetimeLeft(link.expiresAt.epochMilliseconds, nowMs, messages);
  // Past its expiry, a link reads as expiring "in moments".
  const left = lifetime ?? "";
  const soon = lifetime === null ? "yes" : "no";
  // Only a device link should have no level; an invite without one reads "Access".
  const level = link.level === null ? "" : levelLabel(link.level, messages);
  const access = link.level === null ? "none" : "level";
  const person = link.personName;
  const scope = { where: scopeTitle.where, scope: scopeTitle.title };
  const invitation =
    link.signIn && host !== null
      ? link.use === "many"
        ? {
            title: gt("Invitation for anyone"),
            description: gt(
              "Anyone new who opens it can sign in with {host} and join as a Viewer. People already here keep the access they have.",
              { host },
            ),
          }
        : {
            // The label is the Owner's own words, never a name (People and access AC53).
            title:
              link.label === null
                ? gt("Invitation for one person")
                : gt("Invitation for “{label}”", { label: link.label }),
            description: gt(
              "Send it only to the person it's for. They sign in with {host} to use it, and the first account to sign in that isn't already on this server is the one that joins. They'll appear under the name their account gives.",
              { host },
            ),
          }
      : null;
  const title =
    invitation !== null
      ? invitation.title
      : link.use === "many"
        ? gt("Link for anyone")
        : person === null
          ? gt("Link for one person")
          : gt("Link for {person}", { person });
  const description =
    invitation !== null
      ? invitation.description
      : link.use === "many"
        ? gt(
            "{where, select, server {Anyone who opens it joins as a Viewer of this server until it expires in {soon, select, yes {moments} other {{left}}}.} project {Anyone who opens it joins as a Viewer of A project that is no longer listed until it expires in {soon, select, yes {moments} other {{left}}}.} thread {Anyone who opens it joins as a Viewer of A thread that is no longer listed until it expires in {soon, select, yes {moments} other {{left}}}.} other {Anyone who opens it joins as a Viewer of {scope} until it expires in {soon, select, yes {moments} other {{left}}}.}}",
            { ...scope, left, soon },
          )
        : link.kind === "device"
          ? person === null
            ? gt(
                "Open it on the device to add. It pairs one more device as them, and expires in {soon, select, yes {moments} other {{left}}}.",
                { left, soon },
              )
            : gt(
                "Open it on the device to add. It pairs one more device as {person}, and expires in {soon, select, yes {moments} other {{left}}}.",
                { person, left, soon },
              )
          : person === null
            ? gt(
                "{where, select, server {Send it to them. Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on this server, expires in {soon, select, yes {moments} other {{left}}}.} project {Send it to them. Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on A project that is no longer listed, expires in {soon, select, yes {moments} other {{left}}}.} thread {Send it to them. Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on A thread that is no longer listed, expires in {soon, select, yes {moments} other {{left}}}.} other {Send it to them. Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on {scope}, expires in {soon, select, yes {moments} other {{left}}}.}}",
                { ...scope, level, left, soon, access },
              )
            : // A name that ends in a full stop, "Marco R.", ends the sentence itself.
              person.endsWith(".")
              ? gt(
                  "{where, select, server {Send it to {person} Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on this server, expires in {soon, select, yes {moments} other {{left}}}.} project {Send it to {person} Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on A project that is no longer listed, expires in {soon, select, yes {moments} other {{left}}}.} thread {Send it to {person} Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on A thread that is no longer listed, expires in {soon, select, yes {moments} other {{left}}}.} other {Send it to {person} Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on {scope}, expires in {soon, select, yes {moments} other {{left}}}.}}",
                  { ...scope, person, level, left, soon, access },
                )
              : gt(
                  "{where, select, server {Send it to {person}. Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on this server, expires in {soon, select, yes {moments} other {{left}}}.} project {Send it to {person}. Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on A project that is no longer listed, expires in {soon, select, yes {moments} other {{left}}}.} thread {Send it to {person}. Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on A thread that is no longer listed, expires in {soon, select, yes {moments} other {{left}}}.} other {Send it to {person}. Opening it pairs one device as them. {access, select, none {Access} other {{level}}} on {scope}, expires in {soon, select, yes {moments} other {{left}}}.}}",
                  { ...scope, person, level, left, soon, access },
                );
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {link.use === "one" && link.level !== null && raisesToWriting(null, link.level) ? (
            <WritingWarning name={person} change="invite" />
          ) : null}
          <ShareLinkPanel
            environmentId={environmentId}
            token={link.token}
            whoCannotOpen={link.use === "many" ? { many: true } : { many: false, name: person }}
            meta={null}
          />
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={onBack}>
            <T>Back</T>
          </Button>
          <Button onClick={onClose}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
