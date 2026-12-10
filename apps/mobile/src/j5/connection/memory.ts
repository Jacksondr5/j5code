import {
  participantIdentitiesFromResponse,
  type ParticipantIdentities,
} from "@t3tools/client-runtime/j5/participant-identity";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { File, Paths } from "expo-file-system";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../../connection/catalog";
import { writeFileAtomically } from "../../lib/atomic-file";
import { appAtomRegistry } from "../../state/atom-registry";
import { j5Environment } from "../state";
import { runJ5Command } from "../runCommand";
import {
  answerOnItsWay,
  decodeMemory,
  encodeMemory,
  rememberIdentities,
  rememberSpawned,
  retainServers,
  retainSpawned,
  settleNames,
  type ConnectionMemory,
  type SettledNames,
} from "./memory.logic";

export interface MemorySnapshot {
  readonly memory: ConnectionMemory;
  /** Each server's names; a new map only when some server's names change. */
  readonly names: ReadonlyMap<EnvironmentId, ParticipantIdentities>;
  readonly settled: SettledNames;
  /** Servers whose last spawned-children read failed: they answer nothing until it succeeds. */
  readonly failedReads: ReadonlySet<EnvironmentId>;
}

const file = () => new File(Paths.cache, "j5-connection-memory.json");

// Read before the first list paints, so a cold start already knows what it learned last time.
const loadSaved = (): ConnectionMemory => {
  try {
    const saved = file();
    return decodeMemory(saved.exists ? saved.textSync() : null);
  } catch (cause) {
    console.warn("J5 could not read its saved connection memory", cause);
    return decodeMemory(null);
  }
};

type MemoryState = Omit<MemorySnapshot, "names">;

const namesOf = (memory: ConnectionMemory) =>
  new Map([...memory].map(([environmentId, connection]) => [environmentId, connection.names]));

let state: MemoryState = { memory: loadSaved(), settled: new Map(), failedReads: new Set() };
let snapshot: MemorySnapshot = { ...state, names: namesOf(state.memory) };
const listeners = new Set<() => void>();
/** The threads each server's lists asked about this launch; the saved file keeps only those. */
const asked = new Map<EnvironmentId, Set<ThreadId>>();
const namesInFlight = new Map<EnvironmentId, Set<string>>();

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> = Promise.resolve();
const scheduleSave = () => {
  if (saveTimer !== null) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    // Saves follow a read over a connection, so the catalog has loaded: a removed server goes.
    const saved = new Set(appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries.keys());
    const memory = new Map([...state.memory].filter(([id]) => saved.has(id)));
    const contents = encodeMemory(retainSpawned(memory, asked));
    writing = writing
      .then(() => writeFileAtomically(file(), contents))
      .catch((cause) => console.warn("J5 could not save its connection memory", cause));
  }, 500);
};

const publish = (next: Partial<MemoryState>) => {
  state = { ...state, ...next };
  const names = namesOf(state.memory);
  const sameNames =
    names.size === snapshot.names.size &&
    [...names].every(([environmentId, known]) => snapshot.names.get(environmentId) === known);
  snapshot = { ...state, names: sameNames ? snapshot.names : names };
  if (next.memory !== undefined) scheduleSave();
  listeners.forEach((listener) => listener());
};

// Removing a server forgets what it said, as upstream's removal clears its caches and drafts.
appAtomRegistry.subscribe(
  environmentCatalog.catalogValueAtom,
  (catalog) => {
    if (!catalog.isReady) return;
    const saved = new Set(catalog.entries.keys());
    for (const environmentId of [...asked.keys(), ...namesInFlight.keys()])
      if (!saved.has(environmentId)) {
        asked.delete(environmentId);
        namesInFlight.delete(environmentId);
      }
    const memory = retainServers(state.memory, saved);
    const settled = retainServers(state.settled, saved);
    const failedReads = new Set([...state.failedReads].filter((id) => saved.has(id)));
    if (
      memory === state.memory &&
      settled === state.settled &&
      failedReads.size === state.failedReads.size
    )
      return;
    publish({ memory, settled, failedReads });
  },
  { immediate: true },
);

/**
 * Servers whose answers (names, spawned children) are on their way: connected, or on a first
 * attempt. Each server answers for what the person reaches. Elsewhere none is coming.
 */
export const answerExpectedAtom = Atom.make((get) => {
  const expected = new Set<EnvironmentId>();
  for (const id of get(environmentCatalog.catalogValueAtom).entries.keys())
    if (answerOnItsWay(Option.getOrNull(AsyncResult.value(get(environmentCatalog.stateAtom(id))))))
      expected.add(id);
  return expected;
}).pipe(Atom.withLabel("mobile-j5:answer-expected"));

export const connectionMemory = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => snapshot,

  rememberSpawned: (
    environmentId: EnvironmentId,
    requested: ReadonlyArray<ThreadId>,
    spawnedByAgent: ReadonlyArray<ThreadId>,
  ) => {
    const listed = asked.get(environmentId) ?? new Set();
    for (const threadId of requested) listed.add(threadId);
    asked.set(environmentId, listed);
    publish({
      memory: rememberSpawned(state.memory, environmentId, requested, spawnedByAgent),
      failedReads: new Set([...state.failedReads].filter((id) => id !== environmentId)),
    });
  },

  spawnedReadFailed: (environmentId: EnvironmentId) => {
    if (!state.failedReads.has(environmentId))
      publish({ failedReads: new Set(state.failedReads).add(environmentId) });
  },

  /**
   * Reads the names of the ids on screen again, as each screen mounts or reconnects: a title can
   * change after a spawn. The remembered names stay shown meanwhile.
   */
  readNames: async (environmentId: EnvironmentId, participantIds: ReadonlyArray<string>) => {
    const inFlight = namesInFlight.get(environmentId) ?? new Set<string>();
    const ids = [...new Set(participantIds)].filter((id) => !inFlight.has(id));
    if (ids.length === 0) return;
    namesInFlight.set(environmentId, inFlight);
    for (const id of ids) inFlight.add(id);
    try {
      const result = await runJ5Command(j5Environment.readParticipantIdentities, {
        environmentId,
        input: { participantIds: ids },
      });
      // A failed read still settles, so its senders fall back to a stand-in until the next one.
      const settled = settleNames(state.settled, environmentId, ids);
      if (result._tag === "Failure") return publish({ settled });
      publish({
        memory: rememberIdentities(
          state.memory,
          environmentId,
          ids,
          participantIdentitiesFromResponse(environmentId, result.value),
        ),
        settled,
      });
    } finally {
      for (const id of ids) inFlight.delete(id);
    }
  },
};
