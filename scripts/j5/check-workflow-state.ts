// @effect-diagnostics globalConsole:off globalFetch:off - a CI check run as a standalone Node script.
// Upstream's workflow files stay byte-identical to upstream and are kept from running on the fork
// by being disabled in GitHub. That state lives outside git, so this fails when a workflow other
// than J5's own is active: a re-enabled upstream workflow, or a new file from an upstream advance.

/** Active workflows J5 keeps on that are not `j5-*` files. */
const ALLOWED_ACTIVE = new Set(["dynamic/dependabot/update-graph"]);

const response = await fetch(
  `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows?per_page=100`,
  {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    },
  },
);
if (!response.ok) {
  throw new Error(`Listing workflows failed: ${response.status} ${await response.text()}`);
}
const { total_count, workflows } = (await response.json()) as {
  total_count: number;
  workflows: Array<{ path: string; state: string }>;
};
if (total_count > workflows.length) {
  throw new Error(`Only ${workflows.length} of ${total_count} workflows were listed.`);
}
const unexpected = workflows
  .filter(
    ({ path, state }) =>
      state === "active" && !path.startsWith(".github/workflows/j5-") && !ALLOWED_ACTIVE.has(path),
  )
  .map(({ path }) => path)
  .toSorted();
if (unexpected.length > 0) {
  console.error("Workflows active on this repository that J5 does not run. Disable each one:");
  for (const path of unexpected) {
    console.error(
      path.startsWith(".github/workflows/")
        ? `  gh workflow disable -R ${process.env.GITHUB_REPOSITORY} ${path.split("/").at(-1)}`
        : `  ${path} (disable it in Settings, or add it to ALLOWED_ACTIVE)`,
    );
  }
  process.exit(1);
}
console.log(`No workflow outside j5-* is active (${workflows.length} checked).`);
