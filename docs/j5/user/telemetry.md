# Product usage data

This page replaces T3 Code's [product usage data](../../user/telemetry.md) guide for J5 Code:
J5 Code sends its events somewhere else, and sends more of them.

The J5 Code server sends product usage events to J5 Code's own PostHog project, associated with a
hashed random identifier for the installation. To count how many installations one person uses,
the server also sends a hashed identifier for a T3 Connect account when it is signed in to one,
and a random identifier for each device that connects. Events
include the provider, model, reasoning effort, permission mode, turn result, duration, release
channel, and main-agent token totals when available. They also name the features you use, such as
replying in the Inbox, deciding on a Crew roster or sharing with someone, and the tools agents
call, without paths, IDs, or text. Each turn that starts is also reported with who asked for it
(you, an agent, or the server itself), whether a scheduled task started it, and whether the thread
is a seat in a Crew. When an ask between participants ends, the event says how it ended, what kind
of participant was on each side, its urgency, and how long it was open. A playbook run reports its
step count when it starts, and the step it reached when it completes or is cancelled. A Crew
reports how many seats started when it launches. Every fifteen minutes the server reports counts
of working threads, live Crews and waiting asks.

A server that has joined a J5 Connect, the service people sign in with, also reports how J5 Connect
is used. It reports on:

- joining and leaving a J5 Connect. The report says only whether it is the public J5 Connect or one
  a company runs.
- sign-ins that start, finish or fail. A failure carries a broad reason, such as expired, cancelled,
  or J5 Connect unreachable or refusing.
- waiting requests that are let in, declined or run out.
- invitations that are made or used.
- a person adding a sign-in to themselves.
- people being suspended, or having a suspension lifted.
- accounts whose sign-in the J5 Connect stopped accepting, so that only a new sign-in fixes them.

For now, while servers move their people onto J5 Connect, every server with usage data on reports
how many people it has. It also reports how many of them have a J5 Connect account, and how many
don't. It reports these counts fifteen minutes after it starts, and once a day after that.

These reports never include names, email addresses, the address of the J5 Connect, or account IDs.

Events do not include prompts, responses, file contents, authentication tokens, conversation IDs,
raw provider events, child-agent output, or identifiers from your provider accounts. The one
exception is [agent feedback](#agent-feedback), which is off unless you turn it on. Child-agent
token use is excluded from the totals.
When an event arrives, PostHog looks up an approximate location (country, region, city, postcode
and coordinates) from the IP address of the machine running the server, which is often your own
computer, and stores it with the event. The IP address itself is not stored.

Builds that set a relay trace destination also send relay connection traces to Axiom to diagnose
T3 Connect connectivity. J5 Code's releases set none.

## Agent feedback

Agent feedback lets agents tell the J5 team about J5 Code: a J5 Code tool or `j5` command that
did not do what they expected, a confusing instruction, or a missing capability. It is off until
an Owner chooses a mode in **Settings → Labs → Agent feedback**:

- **Off**, the default: agents do not see the feedback tool, and `j5 feedback` stops with a
  message pointing to Labs.
- **When I ask**: agents send a report only when you ask them to.
- **Automatic**: agents also report J5 Code problems they hit on their own, such as a tool that
  failed. These go out without asking you, so they carry only the kind of problem and the tool or
  command it concerns, with no text written by the agent, no outline and no conversation.
  `j5 feedback` sends a report the same way, so it works only in this mode.

A report goes to the same PostHog project as J5 Code's other events, and nowhere else. It is
anonymous: it carries no installation or device identifier and no thread or project ID, and each
report goes out under its own random ID, so reports cannot be tied to your installation or to each
other. The one exception is a `J5CODE_TELEMETRY_TAG` label: if you set one, it is sent with every
report as with every other event, so reports that carry your label can be tied to each other and
to your server's other events. A report also names the provider and the model, and J5 Code's
version and release channel. Nothing is sent while product events are turned off: the report
stays on your machine.

When you ask your agent for a report, J5 Code shows it in the thread as a card with exactly what
would leave your machine, and sends it only if someone who can write to the thread presses
**Send**. **Don't send** sends nothing. The card stays open until it is answered, and the agent
carries on without learning the answer.

A report you approve holds:

- the kind of problem, and the tool or command it concerns, or `general`;
- up to 300 characters each of what the agent expected, what happened and how it worked around
  it, in the agent's words;
- an outline of the recent turns the problem spans, at least the last 5: who spoke, how long each
  message was, which tools ran, whether they worked and how long they took. The outline has no
  text, and tools from your other MCP servers appear only as `mcp`;
- only if you turn on **Include the conversation** in the card, the text of your messages and the
  agent's replies in those turns, up to 1,000 characters a message and 16 KB in all. The card
  shows that text before you send it.

Tool inputs and outputs, files and attachments are never sent. Before a report is saved, J5 Code
removes file paths, your user name, the machine's name, the project's title, the branch and the
Git remote, and anything that looks like a key, a token, an email address or a URL with a
password. It cannot recognise your code, or a name written in a sentence, so include the
conversation only when it holds nothing you would not send.

An agent can show at most 3 report cards and send 3 reports on its own in one turn, and
`j5 feedback` sends at most 10 an hour. `j5 feedback list` shows the reports saved on the machine,
and `j5 feedback list --json` shows exactly what each one holds.

## Turning usage data off

To disable product events and relay tracing, set `T3CODE_TELEMETRY_ENABLED=false` or
`DO_NOT_TRACK=1` in the server's environment before starting it. `DO_NOT_TRACK=1` wins over
`T3CODE_TELEMETRY_ENABLED=true`. Relay tracing also stops when `T3CODE_OTEL_SDK_DISABLED` or
`OTEL_SDK_DISABLED` turns OpenTelemetry export off. The web app in a browser, including one the
`j5` CLI opens, does not read these variables.

On a CI runner the server sends no product events by default. It treats a run as CI when a common
CI variable is set, such as `CI` or `GITHUB_ACTIONS`. To send them from CI anyway, set
`T3CODE_TELEMETRY_ENABLED=true`.

To label your own events, for example while testing a build, set `J5CODE_TELEMETRY_TAG` to a short
label of your choice in the server's environment. The label is sent with every event. It is not
read from your shell profile by the desktop app.

The desktop app reads `T3CODE_TELEMETRY_ENABLED` and `DO_NOT_TRACK` from your shell profile (for
example `~/.zshrc`) on macOS and Linux, so export them there and restart the app. On Windows, set
them as user environment variables.

Exporting diagnostics to your own OpenTelemetry receiver works as T3 Code's guide
[describes](../../user/telemetry.md#export-diagnostics-to-your-own-receiver).
