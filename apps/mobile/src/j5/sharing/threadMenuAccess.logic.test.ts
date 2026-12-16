import { describe, expect, it } from "vite-plus/test";

import { ownersThreadMenuActions } from "./threadMenuAccess.logic";

const menu = [
  { id: "settle", title: "Settle" },
  {
    id: "more",
    title: "More",
    subactions: [
      { id: "rename", title: "Rename" },
      { id: "regenerate-title", title: "Regenerate title" },
      { id: "archive", title: "Archive" },
      { id: "delete", title: "Delete" },
    ],
  },
];

describe("a thread row's menu", () => {
  it("leaves out Archive and Delete, nested too, for someone who is not an Owner", () => {
    expect(ownersThreadMenuActions(menu, false)).toEqual([
      { id: "settle", title: "Settle" },
      {
        id: "more",
        title: "More",
        subactions: [
          { id: "rename", title: "Rename" },
          { id: "regenerate-title", title: "Regenerate title" },
        ],
      },
    ]);
  });

  it("keeps everything for an Owner", () => {
    expect(ownersThreadMenuActions(menu, true)).toEqual(menu);
  });
});
