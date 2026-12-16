import { describe, expect, it } from "vite-plus/test";

import { initialsOf, presentPersonAvatar } from "./personAvatar.ts";

describe("presentPersonAvatar", () => {
  it("gives two people with one name their own colours (People and access AC74)", () => {
    const first = presentPersonAvatar("human:alex-kim-1", "Alex Kim");
    const second = presentPersonAvatar("human:alex-kim-2", "Alex Kim");
    expect(first?.initials).toBe("AK");
    expect(second?.initials).toBe("AK");
    expect(first?.color).not.toBe(second?.color);
  });

  it("keeps a person's colour when their name changes", () => {
    expect(presentPersonAvatar("human:alex-kim-1", "Alex Kim")?.color).toBe(
      presentPersonAvatar("human:alex-kim-1", "Alexandra Kim")?.color,
    );
  });

  it("picks the same colour for an id on every client", () => {
    // The palette is the project icon colours in contract order, gray aside.
    expect(presentPersonAvatar("human:alex-kim-1", "Alex Kim")?.color).toBe("pink");
    expect(presentPersonAvatar("human:alex-kim-2", "Alex Kim")?.color).toBe("fuchsia");
  });

  it("falls back on the name when an older server tells no id", () => {
    expect(presentPersonAvatar(null, "Alex Kim")).toEqual(
      presentPersonAvatar("Alex Kim", "Alex Kim"),
    );
  });

  it("draws nothing for someone without a name", () => {
    expect(presentPersonAvatar("human:alex-kim-1", null)).toBeNull();
  });
});

describe("initialsOf", () => {
  it("takes the first and last words' first letters", () => {
    expect(initialsOf("Priya Natarajan Rao")).toBe("PR");
    expect(initialsOf("priya")).toBe("P");
    expect(initialsOf("   ")).toBe("?");
  });
});
