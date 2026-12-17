import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  ConnectionBlockedError,
  presentConnectionState,
} from "@t3tools/client-runtime/connection";
import { readSavedSuspension } from "@t3tools/client-runtime/j5/sessionRenewal";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { SavedBackendListRow } from "../../components/settings/SavedEnvironmentRows";
import { environmentCatalog } from "../../connection/catalog";

vi.mock(import("@t3tools/client-runtime/j5/sessionRenewal"), async (original) => ({
  ...(await original()),
  readSavedSuspension: vi.fn(),
}));
vi.mock(import("./describeServer"), () => ({
  describeServer: async () => ({
    issuer: "https://connect.example",
    host: "connect.example",
    registered: true,
    serverLabel: "Desk",
  }),
}));

it("replaces even open authentication advice only for the saved server confirming suspension", async () => {
  const blocked = {
    ...AVAILABLE_CONNECTION_STATE,
    phase: "blocked" as const,
    lastFailure: new ConnectionBlockedError({
      reason: "authentication",
      detail: "Clock skew may be the cause",
    }),
  };
  const state = Atom.make(AsyncResult.success(blocked));
  using _state = vi.spyOn(environmentCatalog, "stateAtom").mockReturnValue(state);
  const answer = Promise.withResolvers<void>();
  vi.mocked(readSavedSuspension).mockImplementation((entry) =>
    entry.target.label === "Desk"
      ? Effect.promise(() => answer.promise).pipe(
          Effect.as({
            kind: "suspended" as const,
            server: "Desk",
            host: "connect.example",
            email: "person@example.test",
            lastConfirmedAt: null,
            httpBaseUrl: "https://desk.example/",
          }),
        )
      : Effect.succeed(null),
  );
  const row = (label: string) => {
    const environmentId = EnvironmentId.make(label);
    const target = new BearerConnectionTarget({ environmentId, label, connectionId: label });
    return (
      <SavedBackendListRow
        environment={{
          environmentId,
          label,
          entry: { target, profile: Option.none(), enabled: true },
          displayUrl: null,
          connection: presentConnectionState(blocked),
          serverConfig: null,
          refusedRouteIds: [],
          relayManaged: false,
        }}
        removingEnvironmentId={null}
        onSetEnabled={() => {}}
        onRemove={() => {}}
        onAddRoute={() => {}}
      />
    );
  };
  await using screen = await render(row("Desk"));
  await screen.getByRole("button", { name: "Details" }).click();
  await expect.element(screen.getByText(/Pair it again/)).toBeVisible();
  answer.resolve();
  await expect.element(screen.getByText("Desk couldn't confirm your account")).toBeVisible();
  await expect
    .element(screen.getByText(/Pair it again|Clock skew|did not accept/))
    .not.toBeInTheDocument();
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  await screen.getByRole("button", { name: "Sign in again" }).click();
  expect(open.mock.calls[0]?.[0]).toBe("https://desk.example/api/j5/identity/sign-in");

  await screen.rerender(row("Studio"));
  await expect.element(screen.getByText(/Pair it again/)).toBeVisible();
  await expect.element(screen.getByText(/couldn't confirm your account/)).not.toBeInTheDocument();
});
