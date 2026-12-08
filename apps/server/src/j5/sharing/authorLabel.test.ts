import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { authorLabel } from "./authorLabel.ts";
import { checkedPersonName } from "./personNames.ts";

it.effect("two people never read as one on the author's line", () =>
  Effect.gen(function* () {
    // A name that holds a level in parentheses is refused when it is given or changed.
    const refused = yield* Effect.flip(checkedPersonName("Pat (owner)"));
    assert.strictEqual(refused._tag, "PersonNameError");
    // Any other parentheses stay, and the line carries the name as it is stored.
    const pat = yield* checkedPersonName("Pat");
    const patQa = yield* checkedPersonName("Pat (QA)");
    assert.strictEqual(
      authorLabel({ displayName: pat, level: "collaborator" }),
      "Pat (collaborator)",
    );
    assert.strictEqual(
      authorLabel({ displayName: patQa, level: "collaborator" }),
      "Pat (QA) (collaborator)",
    );
  }),
);

it("an account named by an email address is told to agents by its local part (People and access AC79)", () => {
  assert.strictEqual(
    authorLabel({ displayName: "Alex.Kim@example.test", level: "collaborator" }),
    "Alex.Kim (collaborator)",
  );
  assert.strictEqual(
    authorLabel({ displayName: "Alex <alex@example.test>", level: "owner" }),
    "Alex alex (owner)",
  );
  assert.strictEqual(
    authorLabel({
      displayName: "Alex (alex@work.example,alex@alt.example)",
      level: "collaborator",
    }),
    "Alex (alex,alex) (collaborator)",
  );
  assert.strictEqual(
    authorLabel({ displayName: "alex@work.example/alias@alt.example", level: "collaborator" }),
    "alex/alias (collaborator)",
  );
  assert.strictEqual(
    authorLabel({ displayName: "sam@उदाहरण.भारत", level: "collaborator" }),
    "sam (collaborator)",
  );
  // A quoted local part, and a fullwidth at sign folded before the address is found.
  assert.strictEqual(
    authorLabel({ displayName: '"alex smith"@example.test', level: "collaborator" }),
    "alex smith (collaborator)",
  );
  assert.strictEqual(
    authorLabel({ displayName: "priya＠old.example", level: "collaborator" }),
    "priya (collaborator)",
  );
  // A quoted local part that is itself an address is cut again.
  assert.strictEqual(
    authorLabel({ displayName: '"alex@example.test"@new.example', level: "collaborator" }),
    "alex (collaborator)",
  );
});
