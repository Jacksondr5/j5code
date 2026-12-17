/** The `j5` commands J5's CLI lists beyond upstream's. */
const J5_ONLY_COMMANDS = [
  "j5 auth connect",
  "j5 auth connect redirect-uris",
  "j5 auth connect join",
  "j5 auth connect leave",
  "j5 a2a",
  "j5 a2a send",
  "j5 a2a list",
  "j5 a2a whoami",
  "j5 a2a participant",
  "j5 a2a participant create",
  "j5 a2a token",
  "j5 a2a token issue",
  "j5 a2a peer",
  "j5 a2a peer identity",
  "j5 a2a peer credential",
  "j5 a2a peer add",
  "j5 a2a peer list",
  "j5 a2a peer move",
  "j5 a2a peer remove",
];

/**
 * The command paths a feedback report may name, as J5's CLI lists them: upstream's under `j5`,
 * then J5's own. Upstream's `cli/feedback.test.ts` keeps the result in step with the real CLI.
 */
export const j5CliCommands = (upstream: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...upstream.map((command) => command.replace(/^t3(?= |$)/u, "j5")),
  ...J5_ONLY_COMMANDS,
];
