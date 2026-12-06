import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { ThreadCardIdentity, ThreadCardIdentityView } from "./ThreadCardIdentity";

// Static markup has no GTProvider, so the hooks resolve English the way `m` does before GT starts.
vi.mock("gt-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("gt-react")>();
  const english = (text: string, values: Record<string, unknown> = {}) => {
    const decoded = actual.decodeOptions(text);
    return typeof decoded?.$_source === "string"
      ? actual.gtFallback(decoded.$_source, { ...decoded, $locale: "en" })
      : actual.gtFallback(text, { ...values, $locale: "en" });
  };
  return {
    ...actual,
    useGT: () => english,
    useMessages: () => english,
    T: ({ children }: { children: ReactNode }) => children,
    Var: ({ children }: { children: ReactNode }) => children,
  };
});

it("adds a seat chip for a crew member and the anchor mark for its Captain", () => {
  const live = { crewInstanceId: "crew:1", crewName: "Review Pair" };
  const member = renderToStaticMarkup(
    <ThreadCardIdentityView
      projectName="Alpha"
      membership={{ kind: "member", seat: "builder", crew: live }}
    />,
  );
  expect(member).toContain("Alpha");
  expect(member).toContain("Review Pair · builder");
  expect(member).toContain('data-testid="thread-card-crew-chip"');

  const captain = renderToStaticMarkup(
    <ThreadCardIdentityView projectName="Alpha" membership={{ kind: "captain", crews: [live] }} />,
  );
  expect(captain).toContain('aria-label="Captain. Commands Review Pair"');
  expect(captain).not.toContain(">Captain<");
  expect(captain).toContain("Commands Review Pair");

  const plain = renderToStaticMarkup(<ThreadCardIdentity projectName="Alpha" />);
  expect(plain).toContain("Alpha");
  expect(plain).not.toContain("thread-card-crew-chip");
});
