// J5's own steps in check:changed (fork case fork-tools), run against the same merge base.
export const j5CheckSteps = (base: string) => [
  {
    name: "fork surface",
    args: ["exec", "node", "scripts/j5/check-fork-surface.ts", "--base", base],
  },
];
