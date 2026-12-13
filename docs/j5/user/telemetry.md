# Product usage data

This page replaces T3 Code's [product usage data](../../user/telemetry.md) guide for J5 Code:
J5 Code sends its events somewhere else, and sends more of them.

The J5 Code server sends product usage events to J5 Code's own PostHog project, associated with a
hashed account or installation identifier. To count how many installations one person uses, the
server also sends hashed account identifiers: your T3 Connect account, your OpenAI and Claude
accounts when you are signed in, and a random identifier for each device that connects. Events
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

For now, while servers move their people onto J5 Connect, every server with usage data on reports
how many people it has. It also reports how many of them have a J5 Connect account, and how many
don't. It reports these counts fifteen minutes after it starts, and once a day after that.

These reports never include names, email addresses, the address of the J5 Connect, or account IDs.

Ordinary usage events do not include prompts, responses, file contents, authentication tokens,
conversation IDs, raw provider events, or child-agent output. Child-agent token use is excluded
from the totals.
When an event arrives, PostHog looks up an approximate location (country, region, city, postcode
and coordinates) from the IP address of the machine running the server, which is often your own
computer, and stores it with the event. The IP address itself is not stored.

## Agent feedback

**Agent feedback** in **Settings → Labs** is off by default. When enabled, it lets agents
report problems to the J5 team, not to T3 Code. Reports go anonymously to J5's PostHog project,
separately from usage events. Each has its own random identifier, with no account, installation,
project or thread identifier or telemetry tag. Reports can name the provider, model, tool or
command involved.

- **When I ask:** ask an agent to report a problem. Anyone who can write to that thread can
  review the card and choose **Send** or **Don't send**. The report includes the agent's
  description of what it expected, what happened and any workaround, plus an outline of recent
  turns showing message lengths, tools, timing and outcomes.
- **Automatic:** agents can also report problems without asking. These reports describe the
  category and affected tool or command, without free text, an outline or conversation.
  `j5 feedback` can send this kind of report only in Automatic mode.

In either mode, a report you request needs approval. **Include the conversation** adds the
message and reply text shown on the card. Tool inputs and outputs, files and attachments aren't
included. J5 removes common secrets and identifying details, but it can't recognize all code
or personal information in text. Review it before sending.

J5 saves reports on your server first. Declining a card saves no report. With product usage data
off, saved reports stay on the server. Use `j5 feedback list` to see recent reports or
`j5 feedback list --json` to inspect their contents.

## Controlling product usage data

Builds that set a relay trace destination also send relay connection traces to Axiom to diagnose
T3 Connect connectivity. J5 Code's releases set none.

To disable product events and relay tracing, set `T3CODE_TELEMETRY_ENABLED=false` in the server's
environment before starting it. Relay tracing also stops when `T3CODE_OTEL_SDK_DISABLED` or
`OTEL_SDK_DISABLED` turns OpenTelemetry export off. The web app in a browser, including one the
`j5` CLI opens, does not read these variables.

To label your own events, for example while testing a build, set `J5CODE_TELEMETRY_TAG` to a short
label of your choice in the server's environment. The label applies to ordinary usage events, not
anonymous feedback. The desktop app doesn't read it from your shell profile.

The desktop app reads `T3CODE_TELEMETRY_ENABLED` from your shell profile (for example `~/.zshrc`)
on macOS and Linux, so export it there and restart the app. On Windows, set it as a user
environment variable.

Exporting diagnostics to your own OpenTelemetry receiver works as T3 Code's guide
[describes](../../user/telemetry.md#export-diagnostics-to-your-own-receiver).
