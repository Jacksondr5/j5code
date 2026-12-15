#!/usr/bin/env bash
# The self-hosted Mac's job-started hook (ACTIONS_RUNNER_HOOK_JOB_STARTED in the
# runner's .env, so no workflow can skip it). The runner signs as its owner and
# the repository is public, so it ends every job that isn't a manual dispatch of
# the configured repository on a release ref. Written for macOS's bash 3.2.
set -euo pipefail

bin="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# mac-runner-host.sh's LABEL.
label=dev.j5code.mac-runner

refuse() {
  echo "::error::The self-hosted Mac refuses this job: $1" >&2
  # A failed hook only marks the job failed: always() steps and post steps would
  # still run. Kill the worker first, then the runner, so nothing else does.
  local pid="$PPID" comm hop
  for hop in 1 2 3 4; do
    [[ "$pid" =~ ^[0-9]+$ && "$pid" -gt 1 ]] || break
    comm="$(ps -o comm= -p "$pid" 2>/dev/null || true)"
    if [[ "$comm" == *Runner.Worker ]]; then
      echo "$1" >"$bin/../state/refused" 2>/dev/null || true
      kill -KILL "$pid" 2>/dev/null || true
      launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
      break
    fi
    pid="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ' || true)"
  done
  exit 1
}

allowed_repo=""
if [[ -f "$bin/allowed-repo" ]]; then
  IFS= read -r allowed_repo <"$bin/allowed-repo" || true
fi
[[ -n "$allowed_repo" ]] || refuse "no repository is configured in $bin/allowed-repo"

repository="${GITHUB_REPOSITORY:-}"
event="${GITHUB_EVENT_NAME:-}"
ref="${GITHUB_REF:-}"

[[ "$repository" == "$allowed_repo" ]] || refuse "repository '$repository' is not $allowed_repo"
[[ "$event" == "workflow_dispatch" ]] || refuse "event '$event' is not workflow_dispatch"
case "$ref" in
  refs/heads/j5/main | refs/heads/j5/release-* | refs/heads/j5/preview-* | refs/tags/v*) ;;
  *) refuse "ref '$ref' is not j5/main, a j5/release-* or j5/preview-* branch, or a v* tag" ;;
esac
echo "The self-hosted Mac accepts $event of $repository on $ref."
