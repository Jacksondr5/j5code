#!/usr/bin/env bash
# The Mac side of scripts/j5/mac-runner.ts, which copies this file into
# <runner folder>/bin and runs it over SSH. Everything it installs or writes
# stays in the runner folder; cleanup removes only what release jobs create.
# Written for macOS's bash 3.2.
#
#   mac-runner-host.sh setup    one-time setup, safe to re-run
#   mac-runner-host.sh job      runs one job; reads a JIT runner config on stdin
#   mac-runner-host.sh listen   the LaunchAgent's program; never run it by hand
#   mac-runner-host.sh stop     boots out the LaunchAgent and cleans up
#   mac-runner-host.sh status
set -euo pipefail

RUNNER_VERSION=2.339.0
RUNNER_SHA256=663c02b9a236af59c56083952e19e0e8a92db6118f6dd6bb57f65bb40085d1a0
RUSTUP_VERSION=1.29.3
RUSTUP_SHA256=63752a1919a3a4793173ec70f8f212621a7ce38ba6a246095984482f4de20f9f
# Apple's Developer ID Certification Authority G2 intermediate, which the CLI
# job's `security find-identity -v` needs to see a valid identity.
G2_URL=https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer
G2_SHA256=F16CD3C54C7F83CEA4BF1A3E6A0819C8AAA8E4A1528FD144715F350643D2DF3A
MIN_XCODE=26
LABEL=dev.j5code.mac-runner

bin="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dir="$(dirname "$bin")"
runner="$dir/actions-runner"
state="$dir/state"
logs="$dir/logs"
plist="$dir/$LABEL.plist"
uid="$(id -u)"
domain="gui/$uid"
# What release jobs leave in this user's home. electron-builder ignores ELECTRON_CACHE, so its zip
# lands in ~/Library/Caches/electron; notarytool keeps its cache under the bundle id com.apple.gke.notary.tool.
leftovers=("$HOME/setup-pnpm" "$HOME/.electron-gyp" "$HOME/Library/Caches/electron"
  "$HOME/Library/Caches/com.apple.gke.notary.tool" "$HOME/Library/HTTPStorages/com.apple.gke.notary.tool"
  "$runner/_work")

say() { echo "mac-runner: $*"; }
fail() {
  echo "mac-runner: $*" >&2
  exit 1
}
# A job refused before it touched anything, or one that lost its lock to stop;
# the controller then leaves the Mac alone.
REFUSED=3
refuse() {
  echo "mac-runner: $*" >&2
  exit "$REFUSED"
}

gui_session_up() {
  [[ "$(stat -f %Su /dev/console 2>/dev/null)" == "$(id -un)" ]] && launchctl print "$domain" >/dev/null 2>&1
}

require_gui_session() {
  gui_session_up || fail "$(id -un) has no logged-in GUI session on this Mac. codesign fails outside one; log in at the Mac (or over Screen Sharing) and try again."
}

agent_loaded() { launchctl print "$domain/$LABEL" >/dev/null 2>&1; }
# Captured first: under pipefail, `grep -q` exiting early can fail a pipe whose writer is still writing.
agent_running() {
  local out
  out="$(launchctl print "$domain/$LABEL" 2>/dev/null || true)"
  [[ "$out" == *"state = running"* ]]
}

unquote() { sed -e 's/^[[:space:]]*"//' -e 's/"$//'; }

download() {
  local url="$1" out="$2" sha="$3"
  curl -fsSL --retry 3 -o "$out.partial" "$url"
  if [[ "$(shasum -a 256 "$out.partial" | cut -d' ' -f1 | tr '[:lower:]' '[:upper:]')" != "$(printf '%s' "$sha" | tr '[:lower:]' '[:upper:]')" ]]; then
    rm -f "$out.partial"
    fail "$url does not match its pinned checksum."
  fi
  mv "$out.partial" "$out"
}

brew_prefix() {
  local candidate
  for candidate in /opt/homebrew /usr/local; do
    if [[ -x "$candidate/bin/brew" ]]; then
      echo "$candidate"
      return
    fi
  done
}

xml() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' <<<"$1"; }

check_xcode() {
  local version major
  version="$(xcodebuild -version 2>/dev/null | head -n 1 || true)"
  major="$(sed -nE 's/^Xcode ([0-9]+).*/\1/p' <<<"$version")"
  [[ -n "$major" ]] || fail "xcodebuild found no Xcode. Install Xcode $MIN_XCODE or newer and select it with xcode-select."
  ((major >= MIN_XCODE)) || fail "$version is selected; the release jobs need Xcode $MIN_XCODE or newer."
  say "$version"
}

has_g2() {
  local out
  out="$(security find-certificate -a -Z -c "Developer ID Certification Authority" 2>/dev/null || true)"
  grep -i "SHA-256 hash: $G2_SHA256" >/dev/null <<<"$out"
}

ensure_g2() {
  if has_g2; then
    say "the Developer ID G2 intermediate is in the keychain search list"
    return
  fi
  local keychain="$dir/intermediates.keychain-db" cert="$dir/downloads/DeveloperIDG2CA.cer"
  download "$G2_URL" "$cert" "$G2_SHA256"
  if [[ ! -f "$keychain" ]]; then
    security create-keychain -p "" "$keychain"
    security set-keychain-settings "$keychain"
  fi
  security import "$cert" -k "$keychain" >/dev/null 2>&1 || true
  # Read in a checked substitution: an empty list here would replace the user's whole search list.
  local list current=() keychain_path
  list="$(security list-keychains -d user | unquote)" || fail "could not read the keychain search list."
  [[ -n "$list" ]] || fail "the keychain search list is empty."
  while IFS= read -r keychain_path; do
    if [[ -n "$keychain_path" && "$keychain_path" != "$keychain" ]]; then current+=("$keychain_path"); fi
  done <<<"$list"
  security list-keychains -d user -s ${current[@]+"${current[@]}"} "$keychain"
  has_g2 || fail "imported the Developer ID G2 intermediate into $keychain, but the keychain search list still lacks it."
  say "imported the Developer ID G2 intermediate into $keychain, appended to the search list"
}

install_runner() {
  if [[ "$(cat "$runner/.j5-version" 2>/dev/null || true)" == "$RUNNER_VERSION" ]]; then
    say "GitHub Actions runner $RUNNER_VERSION is installed"
    return
  fi
  local archive="$dir/downloads/actions-runner-osx-arm64-$RUNNER_VERSION.tar.gz"
  download "https://github.com/actions/runner/releases/download/v$RUNNER_VERSION/actions-runner-osx-arm64-$RUNNER_VERSION.tar.gz" "$archive" "$RUNNER_SHA256"
  rm -rf "$runner"
  mkdir -p "$runner"
  tar -xzf "$archive" -C "$runner"
  rm -f "$archive"
  echo "$RUNNER_VERSION" >"$runner/.j5-version"
  say "installed GitHub Actions runner $RUNNER_VERSION"
}

install_rustup() {
  if [[ -x "$dir/cargo/bin/rustup" ]]; then
    say "rustup is installed in $dir/cargo"
    return
  fi
  local init="$dir/downloads/rustup-init"
  download "https://static.rust-lang.org/rustup/archive/$RUSTUP_VERSION/aarch64-apple-darwin/rustup-init" "$init" "$RUSTUP_SHA256"
  chmod +x "$init"
  # Hosted runners have a stable default toolchain, and the desktop build runs plain `cargo`.
  CARGO_HOME="$dir/cargo" RUSTUP_HOME="$dir/rustup" "$init" -y --no-modify-path --profile minimal --default-toolchain stable
  rm -f "$init"
  say "installed rustup $RUSTUP_VERSION in $dir/cargo"
}

write_agent() {
  local prefix path
  prefix="$(brew_prefix)"
  path="$dir/cargo/bin"
  if [[ -n "$prefix" ]]; then
    path="$path:$prefix/bin:$prefix/sbin"
  else
    say "warning: no Homebrew found; jobs get no Homebrew tools on PATH"
  fi
  path="$path:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  # Jobs inherit the listener's environment; the runner's .path file is only written by config.sh.
  cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$(xml "$bin/mac-runner-host.sh")</string>
    <string>listen</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(xml "$path")</string>
    <key>CARGO_HOME</key><string>$(xml "$dir/cargo")</string>
    <key>RUSTUP_HOME</key><string>$(xml "$dir/rustup")</string>
  </dict>
  <key>WorkingDirectory</key><string>$(xml "$runner")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml "$logs/listener.log")</string>
  <key>StandardErrorPath</key><string>$(xml "$logs/listener.log")</string>
</dict>
</plist>
PLIST
  write_guard_env
  say "wrote the LaunchAgent to $plist and the job guard to $runner/.env"
}

write_guard_env() {
  printf 'ACTIONS_RUNNER_HOOK_JOB_STARTED=%s\n' "$bin/mac-runner-guard.sh" >"$runner/.env"
}

# Removes what release jobs leave in this user's home and the runner folder.
# Idempotent: stop and a finishing job may both run it.
cleanup() {
  local status=0
  if [[ -f "$state/signing/search-list" ]]; then
    J5_SIGNING_DIR="$state/signing" /bin/bash "$bin/remove-macos-signing.sh" || status=1
  fi
  rm -rf "${leftovers[@]}"
  # The JIT config's runner credentials; a finished ephemeral runner normally deletes them itself.
  rm -f "$runner/.runner" "$runner/.credentials" "$runner/.credentials_rsaparams" "$state/jit.fifo" "$state/refused"
  if ((status != 0)); then
    say "cleanup could not remove every signing keychain; see above"
  fi
  return "$status"
}

boot_out() {
  if agent_loaded; then
    launchctl bootout "$domain/$LABEL" 2>/dev/null || true
  fi
}

finish_job() {
  local status=$?
  trap - EXIT INT TERM HUP
  local pid
  for pid in ${tail_pid:-} ${writer:-}; do
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
  # After stop, this job no longer owns the lock, and a newer job may be running.
  if [[ "$(cat "$state/lock/owner" 2>/dev/null || true)" == "$$" ]]; then
    boot_out
    if [[ -f "$state/refused" ]]; then
      say "the job guard refused a job: $(cat "$state/refused")"
      rm -f "$state/refused"
      status=1
    fi
    cleanup || status=1
    rm -rf "$state/lock"
    say "cleaned up"
  else
    say "stopped from elsewhere"
    status=$REFUSED
  fi
  exit "$status"
}

case "${1:-}" in
  setup)
    [[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || fail "this runner is for Apple silicon Macs."
    mkdir -p "$dir/downloads" "$state" "$logs"
    require_gui_session
    say "$(id -un) has a GUI session"
    check_xcode
    ensure_g2
    install_runner
    install_rustup
    write_agent
    say "setup is done"
    ;;

  job)
    jit=""
    IFS= read -r jit || true
    [[ -n "$jit" ]] || refuse "no runner config arrived on stdin."
    [[ -f "$plist" && -f "$runner/.j5-version" && "$(cat "$runner/.j5-version")" == "$RUNNER_VERSION" ]] ||
      refuse "the runner is not set up, or is out of date; run setup first."
    [[ -f "$bin/mac-runner-guard.sh" && -s "$bin/allowed-repo" ]] ||
      refuse "the job guard or its allowed-repo file is missing; run setup first."
    gui_session_up || refuse "$(id -un) has no logged-in GUI session on this Mac. codesign fails outside one; log in at the Mac (or over Screen Sharing) and try again."
    mkdir -p "$state" "$logs"
    # One signing job at a time: jobs share this user's keychain search list.
    mkdir "$state/lock" 2>/dev/null || refuse "another job holds $state/lock. If none is running, run stop."
    echo "$$" >"$state/lock/owner"
    if agent_loaded; then
      rm -rf "$state/lock"
      refuse "the LaunchAgent is already loaded; if no job is running, run stop."
    fi
    trap finish_job EXIT INT TERM HUP
    cleanup
    # Rewritten for every job, so no runner starts without its guard.
    write_guard_env
    # The signing snapshot that cleanup restores, as prepare-macos-signing.sh takes it.
    mkdir -p "$state/signing"
    security list-keychains -d user | unquote >"$state/signing/search-list.tmp"
    mv "$state/signing/search-list.tmp" "$state/signing/search-list"
    # The config reaches the listener through a FIFO, so it never sits in a file or in argv.
    mkfifo -m 600 "$state/jit.fifo"
    : >"$logs/listener.log"
    tail -n +1 -F "$logs/listener.log" 2>/dev/null &
    tail_pid=$!
    launchctl bootstrap "$domain" "$plist"
    printf '%s\n' "$jit" >"$state/jit.fifo" &
    writer=$!
    jit=""
    waited=0
    while kill -0 "$writer" 2>/dev/null; do
      ((waited < 60)) || fail "the LaunchAgent did not start within 60 seconds; see $logs/listener.log."
      sleep 1
      waited=$((waited + 1))
    done
    wait "$writer" || fail "could not hand the runner its config."
    writer=""
    say "listening for one job labelled j5-mac"
    # Stop following the agent once stop takes the lock: a newer job may share its label.
    while agent_running && [[ "$(cat "$state/lock/owner" 2>/dev/null || true)" == "$$" ]]; do sleep 5; done
    say "the runner exited"
    ;;

  listen)
    jit=""
    IFS= read -r jit <"$state/jit.fifo" || true
    rm -f "$state/jit.fifo"
    [[ -n "$jit" ]] || fail "no runner config arrived."
    # The listener takes ACTIONS_RUNNER_INPUT_* as arguments and clears them from the environment jobs see.
    ACTIONS_RUNNER_INPUT_JITCONFIG="$jit" exec "$runner/run.sh"
    ;;

  stop)
    # First, so a polling job sees it lost the lock; the lock itself stays until cleanup ends.
    rm -f "$state/lock/owner"
    boot_out
    status=0
    cleanup || status=1
    rm -rf "$state/lock"
    say "stopped and cleaned up"
    exit "$status"
    ;;

  status)
    if gui_session_up; then say "GUI session: up"; else say "GUI session: none (jobs cannot sign)"; fi
    say "runner: $(cat "$runner/.j5-version" 2>/dev/null || echo "not installed") (pinned $RUNNER_VERSION)"
    if [[ -x "$dir/cargo/bin/rustup" ]]; then say "rustup: installed"; else say "rustup: not installed"; fi
    if agent_running; then
      say "LaunchAgent: running"
    elif agent_loaded; then
      say "LaunchAgent: loaded, not running (run stop)"
    else
      say "LaunchAgent: not loaded"
    fi
    if [[ -d "$state/lock" ]]; then say "job lock: held"; fi
    for leftover in "${leftovers[@]}"; do
      if [[ -e "$leftover" ]]; then say "leftover: $(du -sh "$leftover" 2>/dev/null | cut -f1) $leftover"; fi
    done
    if [[ -f "$state/signing/search-list" ]]; then say "leftover: a signing snapshot (run stop)"; fi
    ;;

  *)
    fail "usage: mac-runner-host.sh setup|job|listen|stop|status"
    ;;
esac
