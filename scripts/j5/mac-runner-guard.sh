#!/usr/bin/env bash
# The self-hosted Mac's job-started hook (ACTIONS_RUNNER_HOOK_JOB_STARTED in the
# runner's .env, so no workflow can skip it). The runner signs as its owner and
# the repository is public, so it fails every job before its first step unless
# the job is a manual dispatch of the configured repository on a release ref.
# Written for macOS's bash 3.2.
set -euo pipefail

refuse() {
  echo "::error::The self-hosted Mac refuses this job: $1" >&2
  exit 1
}

repo_file="$(dirname "${BASH_SOURCE[0]}")/allowed-repo"
allowed_repo=""
if [[ -f "$repo_file" ]]; then
  IFS= read -r allowed_repo <"$repo_file" || true
fi
[[ -n "$allowed_repo" ]] || refuse "no repository is configured in $repo_file"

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
