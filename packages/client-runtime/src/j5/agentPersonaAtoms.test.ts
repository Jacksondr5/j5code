import { expect, it } from "@effect/vitest";
import {
  AgentPersonaCatalogError,
  EnvironmentId,
  J5_AGENT_PERSONA_WS_METHODS,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import { createAgentPersonaEnvironmentAtoms } from "./agentPersonaAtoms.ts";

const environmentId = EnvironmentId.make("persona-environment");

type PersonaAtoms = ReturnType<typeof createAgentPersonaEnvironmentAtoms>;
type Target = Parameters<PersonaAtoms["catalog"]>[0];

it.effect.each([
  {
    name: "opening the folder page asks for the folders again while Agent Setup holds a failed load",
    method: J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaLibrarySources,
    answer: { configured: true, folders: [] },
    held: (atoms: PersonaAtoms, target: Target) => atoms.librarySources(target),
    opened: (atoms: PersonaAtoms, target: Target) => atoms.librarySourcesForFolderPage(target),
  },
  {
    name: "opening Agent Setup asks for the catalog again while the pickers hold a failed load",
    method: J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaCatalog,
    answer: { agents: [] },
    held: (atoms: PersonaAtoms, target: Target) => atoms.catalog(target),
    opened: (atoms: PersonaAtoms, target: Target) => atoms.catalogForAgentSetup(target),
  },
  {
    name: "opening the folder page asks for the catalog again while Agent Setup holds a failed load",
    method: J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaCatalog,
    answer: { agents: [] },
    held: (atoms: PersonaAtoms, target: Target) => atoms.catalogForAgentSetup(target),
    opened: (atoms: PersonaAtoms, target: Target) => atoms.catalogForFolderPage(target),
  },
])("$name", ({ method, answer, held, opened }) =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<number>();
    let sent = 0;
    const session = {
      client: {
        [method]: () =>
          Effect.suspend(() => {
            const request = ++sent;
            return Queue.offer(requests, request).pipe(
              Effect.andThen(
                request === 1
                  ? Effect.fail(new AgentPersonaCatalogError({ message: "unreadable" }))
                  : Effect.succeed(answer),
              ),
            );
          }),
      },
    } as unknown as RpcSession.RpcSession;
    const supervisor = EnvironmentSupervisor.of({
      target: new PrimaryConnectionTarget({
        environmentId,
        label: "Persona environment",
        httpBaseUrl: "https://persona.example.test",
        wsBaseUrl: "wss://persona.example.test",
      }),
      state: yield* SubscriptionRef.make<SupervisorConnectionState>({
        ...AVAILABLE_CONNECTION_STATE,
        desired: true,
        network: "online",
        phase: "connected",
        attempt: 1,
        generation: 1,
      }),
      session: yield* SubscriptionRef.make(Option.some(session)),
      prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none()),
      connect: Effect.void,
      disconnect: Effect.void,
      retryNow: Effect.void,
    });
    const atoms = createAgentPersonaEnvironmentAtoms(
      Atom.runtime(
        Layer.succeed(
          EnvironmentRegistry,
          EnvironmentRegistry.of({
            run: (_id: unknown, effect: Effect.Effect<unknown>) =>
              Effect.provideService(effect, EnvironmentSupervisor, supervisor),
            followStream: (_id: unknown, stream: Stream.Stream<unknown>) =>
              Stream.provideService(stream, EnvironmentSupervisor, supervisor),
          } as unknown as EnvironmentRegistry["Service"]),
        ),
      ),
    );
    const target = { environmentId, input: {} };
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const heldReader = held(atoms, target);
    const failed = yield* Deferred.make<void>();
    registry.subscribe(
      heldReader,
      (result) => {
        if (result._tag === "Failure" && !result.waiting) Deferred.doneUnsafe(failed, Effect.void);
      },
      { immediate: true },
    );
    expect(yield* Queue.take(requests)).toBe(1);
    yield* Deferred.await(failed);
    yield* Effect.yieldNow;

    const openedReader = opened(atoms, target);
    registry.mount(openedReader);
    // The refetch is a task on the registry scheduler; this read queues behind it.
    yield* Effect.yieldNow;
    yield* AtomRegistry.getResult(registry, openedReader, { suspendOnWaiting: true }).pipe(
      Effect.exit,
    );
    expect(sent).toBe(2);
    expect(AsyncResult.isSuccess(registry.get(heldReader))).toBe(true);
  }),
);
