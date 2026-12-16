import { expect, it, vi } from "vite-plus/test";
import { makeThreadShellFixture } from "../../test-fixtures";
import { useThreadListActions } from "./useThreadListActions";

const { request, refresh, confirm } = vi.hoisted(() => ({
  request: vi.fn(),
  refresh: vi.fn(),
  confirm: vi.fn(async () => false),
}));

vi.mock("react", () => ({ useRef: (current: unknown) => ({ current }) }));
vi.mock("react-native", () => ({}));
vi.mock("expo-haptics", () => ({ impactAsync: vi.fn(), ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../j5/archive/confirmArchive", () => ({ confirmJ5Archive: confirm }));
vi.mock("../archive/useArchivedThreadSnapshots", () => ({
  refreshArchivedThreadsForEnvironment: refresh,
}));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/presentation", () => ({}));
vi.mock("../../state/server", () => ({}));
vi.mock("../../state/use-thread-outbox", () => ({}));
vi.mock("../../state/thread-order", () => ({}));
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return { threadEnvironment: {}, environmentThreadShells: { threadShellsAtom: Atom.make([]) } };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => request }));

it("keeps the thread when J5's archive warning is declined", async () => {
  const thread = makeThreadShellFixture();
  expect(await useThreadListActions().archiveThread(thread)).toBe(false);
  expect(confirm).toHaveBeenCalledWith(thread);
  expect(request).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});
