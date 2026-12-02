import { peerLinkHealth } from "@t3tools/client-runtime/state/peerLinks";
import type { EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { EllipsisIcon, PencilIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ConnectionStatusDot } from "../../components/ConnectionStatusDot";
import { ITEM_ROW_CLASSNAME } from "../../components/settings/itemRows";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { toastManager } from "../../components/ui/toast";
import { requestConfirmDialog } from "../../confirmDialog";
import { useNowMinute } from "../../hooks/useNowMinute";
import { m, type MessageResolver } from "../../i18n/messages";
import { editableSides, PeerEditDialog } from "../peering/PeerEditDialog";
import { refreshPeers } from "../peering/peeringClient";
import { pairTitle } from "../peering/peerPairs";
import {
  applyLevelChange,
  planLevelChange,
  removableSides,
  removalOf,
  removePair,
  renewableSides,
  type LevelChangePlan,
  type LinkServerFacts,
} from "./linkChanges";
import {
  otherSideOf,
  toolsExpiryOf,
  toolsLevelOf,
  type LinkPair,
  type LinkPairSide,
  type ToolsLevel,
} from "./linkPairs";
import { linkOps, refreshLinks } from "./linksClient";
import { messagesStatusOf, toolsExpiryLine } from "./linkStatus";
import { ToolsLevelPicker, toolsLevelLabel } from "./ToolsLevelPicker";

/** What the row needs to know of a server; null for one this client is not connected to. */
export interface LinkRowServerFacts extends LinkServerFacts {
  /** It runs J5 Code, so messages can be set up with it; a T3 Code server takes tools only. */
  readonly supportsMessaging: boolean;
}

interface DirectionState {
  readonly busy: boolean;
  readonly error: string | null;
}

const IDLE: DirectionState = { busy: false, error: null };

const PRODUCT = "J5 Code";

/** The real time, read when the minute clock ticks. */
const timeAtMinute = (_minute: string) => Date.now();

const names = (servers: ReadonlyArray<{ readonly label: string }>, resolve: MessageResolver = m) =>
  servers
    .map((server) => server.label)
    .reduce((list, last) => resolve(msg("{list} and {last}", { list, last })));

const confirmed = (dialog: Promise<boolean> | undefined) => dialog ?? Promise.resolve(false);

/** Upstream's Linked environments is a setting a person turns on, so they are asked, by name. */
const confirmTurnOn = (servers: ReadonlyArray<{ readonly label: string }>) =>
  confirmed(
    requestConfirmDialog(
      m(msg("Turn on Linked environments?")),
      {},
      {
        confirmLabel: m(msg("Turn on and link")),
        content: (
          <span>
            <T>
              Agents use tools on another server through Linked environments, a <Var>{PRODUCT}</Var>{" "}
              beta. It is off on{" "}
              <span className="font-medium text-foreground">
                <Var>{names(servers)}</Var>
              </span>
              , and this turns it on there.
            </T>
          </span>
        ),
      },
    ),
  );

/**
 * One linked pair: how its messages travel, what each server's agents may do on the other, and
 * the changes a person makes to it. Every change acts on each server this client manages; a
 * server it cannot manage is named where that stops something.
 */
export function LinkPairRow({
  pair,
  factsOf,
  awayOf,
  onSetUpMessaging,
}: {
  readonly pair: LinkPair;
  readonly factsOf: (environmentId: EnvironmentId) => LinkRowServerFacts | null;
  /** A server this client has but is not connected to now. */
  readonly awayOf: (environmentId: EnvironmentId) => boolean;
  readonly onSetUpMessaging: (pair: LinkPair) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [directions, setDirections] = useState<Readonly<Record<string, DirectionState>>>({});
  const [renewing, setRenewing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [editing, setEditing] = useState(false);
  // Re-rendered each minute: a poller that stopped, and a link that ran out, send nothing to re-read for.
  const nowMs = timeAtMinute(useNowMinute());
  const messaging = messagesStatusOf(pair, nowMs, messages);
  const expiry = toolsExpiryOf(pair, DateTime.makeUnsafe(nowMs));
  const expiryLine = toolsExpiryLine(expiry, nowMs, messaging !== null, messages);
  // A level change in flight makes a link the row has not read yet, which a removal would miss.
  const busy =
    renewing || removing || Object.values(directions).some((direction) => direction.busy);
  const title = pairTitle(pair);

  const stateOf = (side: LinkPairSide) => directions[side.environmentId] ?? IDLE;
  const setState = (side: LinkPairSide, next: DirectionState) =>
    setDirections((current) => ({ ...current, [side.environmentId]: next }));
  const refresh = () => {
    for (const side of pair.sides) {
      if (!side.managed) continue;
      refreshPeers(side.environmentId);
      refreshLinks(side.environmentId);
    }
  };

  const apply = async (
    holder: LinkPairSide,
    plan: Exclude<LevelChangePlan, { readonly kind: "blocked" }>,
    failed: string,
  ) => {
    setState(holder, { busy: true, error: null });
    const outcome = await applyLevelChange({ pair, holder, plan, ops: linkOps });
    setState(
      holder,
      outcome.ok
        ? { busy: false, error: null }
        : {
            busy: false,
            error: gt("{failed}: {reason}", { failed, reason: outcome.reason }),
          },
    );
    // A toast, not the row: turning off a pair's only part takes the row away with what it said.
    if (outcome.ok && outcome.note !== null) {
      toastManager.add({
        type: "warning",
        title: gt("A session was left on the other server"),
        description: outcome.note,
      });
    }
    return outcome.ok;
  };

  const changeLevel = async (holder: LinkPairSide, level: ToolsLevel, address?: string) => {
    const plan = planLevelChange({
      pair,
      holder,
      level,
      factsOf,
      awayOf,
      ...(address === undefined ? {} : { address }),
    });
    if (plan.kind === "blocked") {
      setState(holder, { busy: false, error: plan.reason });
      return;
    }
    if (plan.kind === "link" && plan.turnOn.length > 0 && !(await confirmTurnOn(plan.turnOn))) {
      return;
    }
    await apply(
      holder,
      plan,
      level === "off"
        ? gt("Couldn't turn this off")
        : gt("Couldn't set {level}", { level: toolsLevelLabel(level, messages) }),
    );
    refresh();
  };

  const renew = async () => {
    const plans = renewableSides(pair).map((holder) => ({
      holder,
      plan: planLevelChange({ pair, holder, level: toolsLevelOf(holder), factsOf, awayOf }),
    }));
    const turnOn = new Map(
      plans.flatMap(({ plan }) =>
        plan.kind === "link" ? plan.turnOn.map((server) => [server.environmentId, server]) : [],
      ),
    );
    if (turnOn.size > 0 && !(await confirmTurnOn([...turnOn.values()]))) return;
    setRenewing(true);
    let renewed = 0;
    for (const { holder, plan } of plans) {
      if (plan.kind === "blocked") {
        setState(holder, { busy: false, error: plan.reason });
      } else if (await apply(holder, plan, gt("Couldn't renew this"))) {
        renewed += 1;
      }
    }
    refresh();
    setRenewing(false);
    if (renewed === plans.length) {
      toastManager.add({ type: "success", title: gt("Renewed tools for {pair}", { pair: title }) });
    }
  };

  const remove = async () => {
    const { kind, holder, other } = removalOf(pair);
    const proceed = await confirmed(
      kind === "both"
        ? requestConfirmDialog(
            gt("Remove the link between {first} and {second}?", {
              first: pair.sides[0].label,
              second: pair.sides[1].label,
            }),
            { variant: "destructive" },
            {
              confirmLabel: gt("Remove link"),
              content: (
                <span className="flex flex-col gap-2">
                  <span>
                    <T>
                      Their agents can no longer message each other or use tools on the other
                      server.
                    </T>
                  </span>
                  <span>
                    <T>
                      Messages still waiting are cancelled and open Exchanges between them are
                      dropped, and each agent involved is told. Work that one server's agents
                      started on the other keeps running there, but is no longer followed. Crew
                      members there are stopped and archived instead.
                    </T>
                  </span>
                </span>
              ),
            },
          )
        : kind === "ended"
          ? requestConfirmDialog(
              gt("Remove {other} from {holder}?", { other: other.label, holder: holder.label }),
              { variant: "destructive" },
              {
                confirmLabel: gt("Remove link"),
                content: (
                  <span>
                    <T>
                      <Var>{other.label}</Var> no longer holds its side of this link.{" "}
                      <Var>{holder.label}</Var> forgets <Var>{other.label}</Var>, and its agents can
                      no longer use tools there. Messages still waiting on <Var>{holder.label}</Var>{" "}
                      for <Var>{other.label}</Var> are cancelled and open Exchanges with its agents
                      are dropped, and each agent on <Var>{holder.label}</Var> that was involved is
                      told.
                    </T>
                  </span>
                ),
              },
            )
          : requestConfirmDialog(
              gt("Remove {other} on {holder} only?", { other: other.label, holder: holder.label }),
              { variant: "destructive" },
              {
                confirmLabel: gt("Remove here only"),
                content: (
                  <span className="flex flex-col gap-2">
                    <span className="font-medium text-foreground">
                      <T>
                        <Var>{other.label}</Var> will keep its side of this link.
                      </T>
                    </span>
                    <span>
                      <T>
                        This app can't manage <Var>{other.label}</Var> to remove it there.{" "}
                        <Var>{holder.label}</Var> forgets <Var>{other.label}</Var>, and{" "}
                        <Var>{other.label}</Var>'s agents can no longer message{" "}
                        <Var>{holder.label}</Var>'s agents or use tools on <Var>{holder.label}</Var>
                        . Until you remove the link on <Var>{other.label}</Var> too,{" "}
                        <Var>{other.label}</Var> keeps trying to reach <Var>{holder.label}</Var> and
                        its messages fail. Crew members <Var>{other.label}</Var>'s agents have on{" "}
                        <Var>{holder.label}</Var> are stopped and archived.
                      </T>
                    </span>
                    <span>
                      <T>
                        If <Var>{other.label}</Var> linked to <Var>{holder.label}</Var> from the
                        command line, or on an older version of <Var>{PRODUCT}</Var>, that session
                        stays in <Var>{holder.label}</Var>'s Settings → Sharing & access until you
                        revoke it there or it runs out.
                      </T>
                    </span>
                  </span>
                ),
              },
            ),
    );
    if (!proceed) return;
    setRemoving(true);
    const outcome = await removePair(pair, linkOps);
    for (const { side, reason } of outcome.failures) {
      toastManager.add({
        type: "error",
        title: gt("Could not remove the link on {server}", { server: side.label }),
        description: gt("{server} may still be linked with {other}. {reason}", {
          server: side.label,
          other: otherSideOf(pair, side).label,
          reason,
        }),
      });
    }
    for (const note of outcome.notes) {
      toastManager.add({
        type: "warning",
        title: gt("A session was left on the other server"),
        description: note,
      });
    }
    refresh();
    setRemoving(false);
  };

  const shown = messaging === null ? pair.sides.filter((side) => side.link !== null) : pair.sides;
  const levelsKnown = pair.sides.every((side) => side.managed && side.linksRead);
  const toolsOff = pair.sides.every((side) => toolsLevelOf(side) === "off");
  const health = shown.map((side) =>
    side.link === null ? null : peerLinkHealth(side.link, DateTime.makeUnsafe(nowMs)),
  );
  const wrong =
    (messaging?.problems.length ?? 0) > 0 ||
    expiry.kind === "expired" ||
    health.some((each) => each?.kind === "failing") ||
    pair.sides.some((side) => stateOf(side).error !== null);
  const renewDue = expiry.kind === "expired";
  // A saved level says nothing of upstream's setting, which refuses every tool call while off.
  const pausedBy = (holder: LinkPairSide) =>
    holder.link === null
      ? []
      : [holder, otherSideOf(pair, holder)].filter(
          (side) => factsOf(side.environmentId)?.linkedEnvironmentsEnabled === false,
        );
  const paused = pair.sides.some((side) => pausedBy(side).length > 0);
  // A server this app has lost, or a link whose server does not answer: not healthy, not broken.
  const absent =
    pair.sides.some((side) => awayOf(side.environmentId)) ||
    health.some((each) => each?.kind === "unreachable");
  const missingMessaging = pair.sides.find(
    (side) => factsOf(side.environmentId)?.supportsMessaging === false,
  );
  const canSetUpMessaging =
    messaging === null &&
    missingMessaging === undefined &&
    pair.sides.every((side) => side.managed);

  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className="space-y-2">
        <div className="flex min-h-6 items-center gap-1.5">
          <ConnectionStatusDot
            tooltipText={
              messaging?.problems[0] ??
              (paused ? gt("Tools are paused: Linked environments is off") : null) ??
              (absent ? gt("A server isn't answering right now") : null) ??
              expiryLine ??
              (messaging === null
                ? gt("Messaging isn't set up")
                : gt("Linked", { $context: "status of a healthy pair of linked servers" }))
            }
            dotClassName={
              wrong
                ? "bg-destructive"
                : renewDue || messaging === null || paused || absent
                  ? "bg-warning"
                  : "bg-success"
            }
            pingClassName={null}
          />
          <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</h3>
          {renewDue && renewableSides(pair).length > 0 ? (
            <Button
              size="xs"
              variant={expiry.kind === "expired" ? "default" : "outline"}
              disabled={busy}
              onClick={() => void renew()}
            >
              {renewing ? (
                <T>Renewing…</T>
              ) : (
                <T context="verb, renews the pair's tools that ran out">Renew</T>
              )}
            </Button>
          ) : null}
          {canSetUpMessaging ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => onSetUpMessaging(pair)}
            >
              <T>Set up messaging</T>
            </Button>
          ) : null}
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  disabled={busy}
                  aria-label={gt("More actions for {pair}", { pair: title })}
                />
              }
            >
              <EllipsisIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              {renewDue && renewableSides(pair).length > 0 ? (
                <MenuItem onClick={() => void renew()}>
                  <RefreshCwIcon />
                  <T>Renew tools</T>
                </MenuItem>
              ) : null}
              {editableSides(pair).length > 0 ? (
                <MenuItem onClick={() => setEditing(true)}>
                  <PencilIcon />
                  <T>Edit address</T>
                </MenuItem>
              ) : null}
              {renewableSides(pair).length > 0 || editableSides(pair).length > 0 ? (
                <MenuSeparator />
              ) : null}
              <MenuItem
                variant="destructive"
                disabled={removableSides(pair).length === 0}
                onClick={() => void remove()}
              >
                <Trash2Icon />
                {removing ? (
                  <T>Removing…</T>
                ) : (
                  <T context="verb, menu item that removes the link between two servers">Remove…</T>
                )}
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>

        <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
          <dt className="pt-0.5 text-muted-foreground">
            <T context="row heading: how agents on the two servers message each other">Messages</T>
          </dt>
          <dd className="flex min-w-0 flex-col gap-0.5 text-sm text-foreground">
            {messaging === null ? (
              <span className="text-warning-foreground">
                {/* "Tools work" would contradict a paused or unanswered direction below. */}
                {paused || absent ? "" : `${gt("Tools work.")} `}
                {missingMessaging === undefined
                  ? gt("Messaging isn't set up.")
                  : gt("Messaging needs {product} on {server}.", {
                      product: PRODUCT,
                      server: missingMessaging.label,
                    })}
              </span>
            ) : (
              <>
                <span>
                  {messaging.travel}
                  {messaging.state === null ? null : (
                    <span className="text-muted-foreground"> · {messaging.state}</span>
                  )}
                </span>
                {messaging.reach === null ? null : <Detail>{messaging.reach}</Detail>}
                {messaging.problems.map((problem) => (
                  <Detail key={problem} tone="destructive">
                    {problem}
                  </Detail>
                ))}
              </>
            )}
          </dd>

          <dt className="pt-1.5 text-muted-foreground">
            <T context="row heading: what each server's agents may do on the other">Tools</T>
          </dt>
          <dd className="flex min-w-0 flex-col gap-2">
            {shown.map((holder, index) => {
              const other = otherSideOf(pair, holder);
              const state = stateOf(holder);
              const linkHealth = health[index] ?? null;
              const readable = holder.managed && holder.linksRead;
              return (
                <div key={holder.environmentId} className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex min-h-7 items-center justify-between gap-3">
                    <span className="min-w-0 text-sm text-foreground">
                      <T>
                        <span className="font-medium">
                          <Var>{holder.label}</Var>
                        </span>
                        's agents on{" "}
                        <span className="font-medium">
                          <Var>{other.label}</Var>
                        </span>
                      </T>
                    </span>
                    <ToolsLevelPicker
                      value={toolsLevelOf(holder)}
                      holder={holder.label}
                      other={other.label}
                      unknown={!readable}
                      // Off is all that can be chosen without the other server, so Off has no choice left.
                      disabled={
                        busy || state.busy || (!other.managed && toolsLevelOf(holder) === "off")
                      }
                      onlyOff={!other.managed}
                      onChange={(level) => void changeLevel(holder, level)}
                    />
                  </div>
                  {!holder.managed ? (
                    <Detail>
                      {gt(
                        "{away, select, true {This app isn't connected to {label} right now} other {This app can't manage access on {label}}}, so it can't show or change this.",
                        { away: awayOf(holder.environmentId), label: holder.label },
                      )}
                    </Detail>
                  ) : !holder.linksRead ? (
                    <Detail>
                      {gt("Couldn't read {server}''s links.", { server: holder.label })}
                    </Detail>
                  ) : !other.managed ? (
                    <Detail>
                      {toolsLevelOf(holder) === "off"
                        ? gt(
                            "{away, select, true {This app isn't connected to {label} right now} other {This app can't manage access on {label}}}, so this can't be turned on.",
                            { away: awayOf(other.environmentId), label: other.label },
                          )
                        : gt(
                            "{away, select, true {This app isn't connected to {label} right now} other {This app can't manage access on {label}}}, so this can only be turned off.",
                            { away: awayOf(other.environmentId), label: other.label },
                          )}
                    </Detail>
                  ) : null}
                  {pausedBy(holder).length > 0 ? (
                    <Detail tone="warning">
                      {gt(
                        "Paused: Linked environments is off on {servers}. Turn it on there in Settings → Labs.",
                        { servers: names(pausedBy(holder), messages) },
                      )}
                    </Detail>
                  ) : null}
                  {linkHealth?.kind === "unreachable" ? (
                    <Detail>
                      {linkHealth.detail ??
                        gt("{other} isn't answering {holder} right now.", {
                          other: other.label,
                          holder: holder.label,
                        })}
                    </Detail>
                  ) : linkHealth?.kind === "failing" ? (
                    <Detail tone="destructive">{linkHealth.detail}</Detail>
                  ) : null}
                  {state.error === null ? null : <Detail tone="destructive">{state.error}</Detail>}
                </div>
              );
            })}
            {expiryLine === null ? null : (
              <Detail tone={expiry.kind === "expired" ? "destructive" : "muted"}>
                {expiryLine}
              </Detail>
            )}
            {messaging !== null && levelsKnown && toolsOff ? (
              <Detail>
                <T>Choose a level to let one server's agents use tools on the other.</T>
              </Detail>
            ) : null}
          </dd>
        </dl>
      </div>
      {editing ? (
        <PeerEditDialog
          pair={pair}
          onClose={() => setEditing(false)}
          onOriginChanged={(changed, origin) => {
            const holder = pair.sides.find((side) => side.environmentId === changed.environmentId);
            // The link was made at the address messages took; it follows them to the new one. One
            // that ran out is left alone: only the person renews a link.
            if (
              holder?.link != null &&
              peerLinkHealth(holder.link, DateTime.makeUnsafe(Date.now())).kind !== "expired"
            ) {
              void changeLevel(holder, holder.link.access, origin);
            }
          }}
        />
      ) : null}
    </div>
  );
}

function Detail({
  tone = "muted",
  children,
}: {
  readonly tone?: "muted" | "warning" | "destructive";
  readonly children: ReactNode;
}) {
  return (
    <span
      className={
        tone === "destructive"
          ? "text-xs text-destructive"
          : tone === "warning"
            ? "text-xs text-warning-foreground"
            : "text-xs text-muted-foreground"
      }
    >
      {children}
    </span>
  );
}
