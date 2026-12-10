# J5 Code branding boundary

J5 Code keeps upstream's internal names stable and owns only the identifiers that people,
operating systems, installers, and deep-link dispatchers use. Recheck this inventory after every
upstream pin advance.

## Canonical identity

Fork-owned values live in `scripts/lib/j5-branding.ts`:

| Surface                 | Production                                                                                                                                             | Development / preview                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Display name            | `J5 Code`                                                                                                                                              | `J5 Code (Dev)`, `J5 Code (Nightly)`, `J5 Code Preview`                                                                                              |
| Desktop / mobile app ID | `codes.jackson.j5code`                                                                                                                                 | `.dev` and `.preview` suffixes                                                                                                                       |
| URL scheme              | `j5code`                                                                                                                                               | `j5code-dev`, `j5code-preview`                                                                                                                       |
| Default desktop state   | `~/.j5code/userdata`                                                                                                                                   | `~/.j5code/dev`                                                                                                                                      |
| Default server state    | `~/.j5code/userdata`                                                                                                                                   | `~/.j5code/dev`                                                                                                                                      |
| Desktop App Support     | `j5code`                                                                                                                                               | `j5code-dev`                                                                                                                                         |
| Linux executable        | `j5code`                                                                                                                                               | `j5code-dev`                                                                                                                                         |
| Desktop artifact prefix | `J5-Code-`                                                                                                                                             | same                                                                                                                                                 |
| CLI command on PATH     | `j5` (`J5_BRANDING.cli.command`; web `CLI_COMMAND` reads it for the hosted empty state and triage copy; `packageName` is the historical npm name only) | launcher script `~/.local/bin/j5` running `<home>/runtime/versions/<v>/j5` (a symlink before v0.1.11); the desktop app's launcher is `<home>/bin/j5` |
| Background service      | `j5code.service` (systemd), `codes.jackson.j5code.service` (launchd)                                                                                   | same                                                                                                                                                 |
| CLI release repository  | `Jacksondr5/j5code`                                                                                                                                    | archives `t3-<v>-<platform>.tar.gz` (`.zip` on win32), `SHA256SUMS`, `install.sh`                                                                    |

The macOS development launcher adds a checkout-derived suffix to the development bundle ID so
multiple J5 checkouts can coexist. Production remains exactly `codes.jackson.j5code`.

## Pin-advance audit sites

- Home resolution: `apps/server/src/cli/config.ts`, `app.ts`, `pair.ts`, `theme.ts`, `triage.ts`,
  `browser.ts`, `trace.ts`, `cloud/bootService.ts`, `cloud/serviceProtocol.ts` (the unit's home,
  read back from `J5CODE_HOME`), `serviceLauncher.ts`, `packages/shared/src/devHome.ts`, and
  `scripts/dev-runner.ts` (whose live-home check, new at v0.1.11, compares with `~/.j5code`). Explicit CLI home outranks worktree isolation; worktree dev
  state outranks an ambient home. Pairing must target the same resolved state. The dev runner's
  first-start seed reads `~/.j5code/userdata/statev2.sqlite` and runs only when asked (FORK.md case 83).
- SSH runner homes: `packages/ssh/src/tunnel.ts` uses `~/.j5code` for both release-archive runtimes (under
  `~/.j5code/runtime/versions`) and node-script runners; `~/.t3/ssh-launch` remains transport bookkeeping.
  A host that cannot download the archive is told to install `j5` with J5's release `install.sh`
  (v0.1.11), where upstream's names `t3.codes/install.sh`.
  The device tools' state on a remote simulator host also keeps upstream's path, `~/.t3/device`
  (`apps/server/src/device/sshDeviceScript.ts`).
- Release archives and installers (FORK.md case 40): `packages/shared/src/cliRelease.ts`
  (`CLI_RELEASE_REPOSITORY`), `scripts/install.sh`, `scripts/install.ps1` (whose GitHub requests
  send the User-Agent `j5-install`, where upstream's send `t3-install`), and
  `scripts/smoke-cli-archive.ts` (scratch `J5CODE_HOME`). Update everything is upstream's as
  shipped; `updateEverythingRun.tsx` names the app with `APP_BASE_NAME`.
- One server per home (FORK.md cases 25 and 84): the one-owner messages in `apps/server/src/serverOwnership.ts`,
  `serviceLauncher.ts`, the desktop dialogs in `apps/desktop/src/backend/DesktopHomeOwner.ts`
  (in `DesktopBackendPool.ts` before v0.1.11), the bootstrap dialog "This J5 home is unavailable"
  in `apps/desktop/src/app/DesktopApp.ts`, and the WSL refusal in
  `apps/desktop/src/wsl/DesktopWslBackend.ts` say J5 Code, J5 home and `J5CODE_HOME`. The message for a home whose background service predates the lock
  (`OlderBootServiceError`, and the same advice in both desktop dialogs) names `j5` and J5's
  installer where upstream's names `t3` and `npx t3@latest`, and the version it compares with is
  J5's (`J5_FIRST_OWNERSHIP_LOCK_VERSION`).
- Agent systemd units (FORK.md case 25): `apps/server/src/process/agentScope.ts` names the slices
  `app-j5code-agents.slice` and `app-j5code-agents-<hash>.slice` and the scopes
  `j5code-<name>-<id>.scope`, so J5's agents never share a slice with an installed T3 Code's, and
  the cleanup of an agent's leftover units stops `j5code-` scopes.
- Windows background service (v0.1.11; FORK.md cases 25 and 41, register D20): the Task
  Scheduler task is `j5code-<domain>-<user>` (`serviceTaskName` in `apps/server/src/serviceLauncher.ts`),
  its copy lives in `%LOCALAPPDATA%\j5code\j5code-task.xml` (`cloud/bootService.ts` and the
  launcher's own lookup, which must agree), its description is "J5 Code server", and its
  launcher reads `J5CODE_HOME`, where upstream's names `t3code-<domain>-<user>`, `%LOCALAPPDATA%\t3code`
  and "T3 Code server". `schtasks /Create /F` overwrites a task of the same name, so a shared name
  would replace an installed T3 Code's task. Not verified on Windows.
- Background service and CLI copy (FORK.md case 41): `apps/server/src/cloud/bootService.ts` and
  `cloud/j5/legacyBootService.ts` (service names), and `apps/server/src/cli/update.ts`, `uninstall.ts`,
  `updateProgress.ts`, and `service.ts` (`j5` strings, cgroup `/j5code.service`, `j5.cmd`). The
  recovery steps in `cloud/servicePreflight.ts` name `j5`, the release's `install.sh` on
  `Jacksondr5/j5code` and `~/.local/bin/j5`; `cloud/ConnectReachability.ts` and
  `cloud/CliTokenManager.ts` (with its test) say `j5 connect`; `cli/doctor.ts` names the database
  from before J5's first archive release, 0.0.44, where upstream's says 0.1.0, and "a J5 Code
  version"; `cli/managedChatGptToken.ts` says to reconnect in J5 Code; and `cli/thread.ts`, behind `j5 thread`
  (FORK.md case 82), says J5 Code and `j5` and signs in as `j5-thread-cli`.
- The command's name where the server looks it up or prints it: `apps/server/src/binCli.ts` (the
  root command and its help path), `cli/invocation.ts` (`isCommandAvailable("j5")` and the
  command it renders), `cli/browser.ts` (`j5 browser setup`), `cloud/CloudLink.ts`
  (`j5 connect link`), `cli/server.ts` (`j5 --help` and `j5 ./my-project` for an unknown
  command), `cli/theme.ts` (`j5 theme clear`), and
  `packages/client-runtime/src/preview/serverBrowserStream.ts` (`sudo j5 browser setup`).
- Names J5 gives in other services: the EAS simulator session name in
  `apps/server/src/device/EasDeviceHost.ts` (`J5 Code · <label> · <hex>`), shown in Expo's dashboard.
- Triage (`j5 triage`, and the in-app triage upstream added at v0.1.7): `apps/server/src/triage/triagePrompt.ts`
  (in `cli/` before v0.1.7) and its repo copy `.github/triage/PLAYBOOK.md` name J5 Code, and
  `apps/server/src/triage/TriageService.ts` points at `Jacksondr5/j5code` (`T3CODE_REPOSITORY_URL`).
  They clone and search `Jacksondr5/j5code`, refresh the playbook from `j5/main`, and file issues there with the `via-triage` template and label
  (`.github/ISSUE_TEMPLATE/via-triage.yml`). They say nothing of `npx`, since J5 publishes no npm
  package. Upstream's copies point at `pingdotgg/t3code` and
  `main`; re-apply after an advance that touches them.
- Security policy: `.github/SECURITY.md` and the root `SECURITY.md` (new at v0.1.11, upstream's
  trust model for auditors) are deleted, and upstream's `AGENTS.md` line that sends auditors to
  it is not ported (Jackson's decision A3 of 2026-11-22). Upstream's files send reports to T3
  Tools' address, and J5 has no private reporting channel yet; with either file present, GitHub
  would show it as J5's security policy. Keep both deleted when an advance changes them.
- Desktop runtime identity and state: `DesktopEnvironment.ts`, `DesktopStatePaths.ts`,
  `DesktopEarlyElectronStartup.ts`, `DesktopAppIdentity.ts`, `DesktopUserData.ts` (profile names;
  never a T3 profile), `wsl/DesktopWslEnvironment.ts` (`~/.j5code/wsl-runtime`), the user-visible
  app name in `permissions/MacPermissionHelper.ts`, and `apps/desktop/src/compileCache.ts` (a
  `j5code` compile-cache directory). `DesktopAppIdentity.ts` sets Electron's app name to the
  display name without its parentheses ("J5 Code", "J5 Code Nightly"), where upstream joins base
  name and stage, which would give "J5 Code Beta".
- Desktop CLI launcher and its Settings install (FORK.md case 57): `DesktopCliShim.ts` (the file name
  `j5` / `j5.cmd`, the `MARKER` line, the exported `J5CODE_HOME`), `DesktopCliCommand.ts` (link
  names and messages, the `j5` / `j5.cmd` / `j5.exe` its first-launch install backs off from, and
  the shell profile line Add to PATH writes, which ends in J5's `# Added by J5 Code; …` marker
  where upstream's says `# Added by T3 Code`), and the copy of
  `apps/web/src/components/settings/CliCommandSettingsRow.tsx` and the Welcome page's PATH setup
  (`WelcomePage.tsx`). Upstream's files say `t3` and `T3CODE_HOME`; re-apply after an advance
  that touches them.
- `j5 install` (v0.1.11; FORK.md case 50): `apps/server/src/cli/install.ts` links `j5` / `j5.cmd`
  and, for a runtime that is not the standalone one, points at J5's release `install.sh` /
  `install.ps1` on `Jacksondr5/j5code`, where upstream's links `t3` and points at
  `t3.codes/install.sh` / `install.ps1`.
- Install commands shown in the web app: `apps/web/src/components/InstallT3Commands.tsx` (used by
  the hosted empty state) shows `curl -fsSL https://j5.codes/install.sh | sh` and J5's release
  `install.ps1` on GitHub, and names `j5`; the file keeps upstream's name.
- Desktop OS integration: `electron-launcher.mjs`, `ElectronProtocol.ts`,
  `DesktopLinuxUrlHandler.ts`, and the server renderer-origin allowlist, `DESKTOP_RENDERER_ORIGINS`
  in `apps/server/src/httpCors.ts`.
- Linux capture: `apps/desktop/src/snapShot/{KdeSnapShot,HyprlandSnapShot,GnomeCaptureSetup,linuxCaptureSession}.ts` and `apps/desktop/gnome-extension/`. The GNOME extension accepts capture requests only from J5's own bus names (`j5code.SnapShot`, `j5code-dev.SnapShot`, from the Linux app id). The rest still use upstream helper directories, desktop/extension identities and bus names, so they can collide with an installed T3 Code. J5 ships no Linux desktop build, so they are not isolated.
- Desktop packaging: `apps/desktop/package.json`, `scripts/build-desktop-artifact.ts` (including
  the generated package's `homepage`, `https://j5.codes`, and the macOS usage strings such as
  `NSLocalNetworkUsageDescription`), and both DMG background SVGs.
- Prompt links (FORK.md case 76): `packages/shared/src/promptLinks.ts` (`APP_SCHEME` and
  `promptLinkDeepLink`'s default scheme are `j5code`, no https origin is J5's hosted app by
  default, and its errors name J5 Code); "Copy prompt link" on web
  (`components/promptLinks/copyPromptLink.ts`) and mobile
  (`features/prompt-links/prompt-link-actions.ts`) copies a `j5code://` link; the prompt-link
  views `NewThreadLinkView.tsx`, `linkedPrompt.ts` and `HostedPromptLinkLanding.tsx` (whose
  download link is `https://j5.codes/download`) name J5 Code.
- App icons: each channel's Icon Composer `text.svg` under `assets/` is a paper boat from the
  marketing site (`BoatSprite.astro`, `PersonaScene.astro`): production the Captain, dev a
  speedboat, nightly the Reviewer's sloop with its searchlight. Each is flattened to plain
  `<path>` elements and fitted around 64,64 inside the 90×75pt box that
  `scripts/export-android-icons.ts` uses (`TEXT`), because that script lifts those paths for
  each channel's Android foreground (`android-icon-foreground-<variant>.png`, wired in
  `apps/mobile/app.config.ts`; upstream shares one foreground). Dev keeps upstream's blueprint,
  with `annotations.svg` redrawn around the speedboat, and nightly keeps upstream's night sky.
  Production adds a `background.svg` layer, the site hero's navy with its sea glow and contour
  lines, which the Android script also renders as `android-icon-background-prod.png` for the
  release adaptive icon. Generated files keep upstream's names (`black-*`, `t3-black-*`).
  `android-icon-mark.png` and `android-notification-icon.png` are flat Captain silhouettes with
  the deck, mast, star and portholes cut out, rendered once from the Captain layer. If upstream
  redraws its icon sources, keep the J5 layers and re-export (`assets/README.md`). Icon
  Composer 27's "macOS pre-Tahoe" export comes out full-bleed, so the three `*-macos-1024.png`
  files are its plain macOS export at design generation 26, scaled to 824×824 at a 100px inset
  over a black drop shadow (alpha 0.3, 8px down, blur sigma 12) that matches upstream's.
- Mobile OS identity and links: `apps/mobile/app.config.ts`, mobile package scripts, `App.tsx`,
  `src/lib/appLinking.ts` (scheme-only `j5code` wake links), pairing QR handling, the Agent Activity
  widget, and the Android subscription-usage widget, whose strings are in
  `src/widgets/SubscriptionUsage.android.tsx` and `app.config.ts`. Its deep link comes from
  `Linking.createURL` in `SubscriptionUsageCoordinator.tsx`, so it follows the app's scheme.
  The mobile header's `components/CompactBrandTitle.tsx` draws `J5Wordmark` and labels itself
  "J5 Code, …" (as do `WorkspaceRootScreen.tsx` and `PullRequestToolbar.android.tsx`), and
  `ThreadFeed.tsx` says "Sent by J5 Code". Settings › Legal opens j5.codes
  (`src/features/settings/lib/legal-document-url.ts`), whose allowlist keeps only the legal and
  privacy pages: J5 has no terms of service or security policy page.
- Mobile developer tooling: `scripts/mobile-native-client.ts` (development bundle id, the
  prebuilt iOS project/scheme/app name, the built iOS artifact's name and the dev-client deep
  link's scheme), `scripts/mobile-showcase.ts` (production app id, scheme
  and iOS project name), and `.agents/skills/test-t3-mobile/scripts/pair-client.sh` (app id and
  link scheme) read `J5_BRANDING.mobile`; `mobileNativeProjectName` mirrors Expo's prebuild
  naming (`J5 Code Dev` → `J5CodeDev`). The skill's `SKILL.md` documents the same app name and
  state paths as prose, so update it by hand when they change.
- Web fallback identity: `apps/web/src/branding.ts` (including `CLI_COMMAND = "j5"`, the
  release-archive PATH command), `versionSkew.ts` `manualServerUpdateCommand` (`j5 update <version>`),
  the `components/ServerUpdateAction.tsx` success copy, the `components/desktopUpdate.logic.ts`
  release repository (`DEFAULT_DESKTOP_RELEASE_REPOSITORY`, `Jacksondr5/j5code`, which upstream made
  configurable at the 2026-10-24 advance) and its Rosetta messages, the pre-React boot shell in
  `apps/web/index.html`, and the fork-owned `apps/web/src/j5/branding/J5Wordmark.tsx` connected at
  the sidebar's small `SidebarChrome.tsx` seam (it takes an optional `className`, so the brand uses
  upstream's `h-[1cap]` sizing), and the assistant author heading in
  `components/chat/TimelineAssistantRows.tsx`, which reads `APP_BASE_NAME` from `branding.ts`
  instead of upstream's literal "T3 Code", as does the "Sent by" label on a message the app wrote
  itself (`TimelineUserMessageRow.tsx`). `TimelineToolActivityIcon.tsx` draws `J5Wordmark` on
  t3-code MCP tool rows. It, `V2LifecycleRow.tsx`'s created-thread row and
  `ui/standalone-page.tsx` pass `aria-hidden` where upstream hid its mark, so only the sidebar's
  mark is announced as "J5". `branding.ts`'s `DESKTOP_DOWNLOAD_URL` is `https://j5.codes/download`;
  `HostedEmptyState.tsx` builds its `j5 connect` and `j5 pair --person "<your name>"` (register
  D36) commands on `CLI_COMMAND`;
  the boot error page in `apps/web/src/lib/bootError.ts` (with `bootError.test.ts`) names J5 Code
  in its six strings, falls back to `j5 triage`, links `https://j5.codes/download` and files bug
  reports on `Jacksondr5/j5code`; the preview shortcut's "Open J5 Code in the desktop app" toast
  is in `apps/web/src/shortcuts/chatRouteCommands.ts` (in `routes/_chat.tsx` until v0.1.3);
  `settings/SavedEnvironmentRows.tsx` says `j5 connect link`; and
  `pullRequest/PullRequestsPage.tsx` asks to update J5 Code servers.
- Shared client copy: `packages/client-runtime` has no branding import, so most of its
  user-visible strings stay product-neutral: `connection/compatibility.ts` ("Update the server on
  …"), `connection/outdatedHostUpdate.ts`, `relay/errorPresentation.ts`, and
  `state/pullRequestDiffHttp.ts` ("quit and reopen the app"). Where upstream's copy names the
  product, it says J5 Code: `connection/diagnosis.ts` (including `j5 connect status`),
  `connection/hostFreeze.ts`, `state/threadRequests.ts`, `state/projectRemoval.ts`, and the
  pairing-code label "J5 Code link" in `state/peerPairingCode.ts`.
- Pairing app link: `packages/shared/src/remote.ts` builds and reads `j5code://pair?pairingUrl=…`
  (any `j5code-*` channel scheme), which `j5 pair` and server startup print, the desktop app opens
  and mobile's QR scan unwraps; upstream's is `t3code://pair`. The linked-environment code hints
  say `j5 pair --person <name>` (web `settings/LinkedEnvironmentsSettings.tsx`) and `j5 pair`
  (mobile `connection/ConnectionsNewRouteScreen.tsx`).
- Linked environments (v0.1.7): the session a link signs in with is labelled `J5 Code · <label>`
  (`apps/server/src/peer/PeerLinks.ts`, matched in `PeerLinks.testkit.ts`), and web's Forget
  dialog names it so; the link errors there say J5 Code, including v0.1.11's "answered, but not as
  a J5 Code environment this version understands".
- Agent-facing text upstream added at v0.1.7: the HTML render layout guide in
  `packages/shared/src/htmlRender.ts`, and the release-notes prompt in
  `scripts/generate-release-notes.ts`, which J5's release job runs to write the notes people read.
- User-visible copy and marks (2026-10-04): every string a person or an agent reads names the
  product "J5 Code" (bare "T3" becomes "J5"), across web, desktop, mobile, the server's CLI and
  error messages, agent instructions and MCP tool titles, native capture helpers, and the
  provider packages (`packages/provider-core`, `provider-pi`, `provider-muse`, `provider-cursor`
  and `provider-opencode`, including the Cursor Keychain message in `accountUsage.ts` and
  OpenCode's server-URL hint in `settings.ts`) and the source-control packages (GitCafe's
  "from J5 Code", and the Forgejo sign-in hint in
  `packages/source-control-forgejo/src/server/ForgejoPullRequestProvider.ts`). Server copy upstream added since the last pin includes `j5 doctor`
  (`cli/doctor.ts`, `persistence/DatabaseMaintenance.ts`), the restart work-log rows
  (`orchestration-v2/RestartContinuation.ts`), the note an agent reads after a restart cut its
  background work (`RestartBackgroundNote.ts`), and in Settings "Open pull requests in J5 Code"
  (`IntegrationsSettings.tsx`, `settingsSearch.ts`, `SettingsPanels.logic.ts`), `scopedSettings.ts`
  and the `j5 connect link` hint in `ConnectionsSettings.tsx`. The 2026-10-24 advance added the
  database error messages in `orchestration-v2/UserFacingErrors.ts`, the in-app browser's
  messages and AppArmor comment (`j5 browser setup`) in `preview/PreviewBrowserHost.ts`, and
  Claude's notice that it "could not confirm Claude bypass permissions", which says J5 in
  `orchestration-v2/Adapters/ClaudeAdapterV2.ts`. Agent-visible MCP
  tool descriptions and errors say "J5 thread", and `request_secret`'s delivery description in
  `packages/contracts/src/orchestratorMcp.ts` says "a J5 tool". Since v0.1.3 the preview tools'
  shared descriptions are in `packages/contracts/src/previewAutomation.ts`; it names no product,
  and its one J5 edit is FORK.md case 74's profile wording, not branding. `THREAD_READ_OBJECT` in
  `apps/web/src/components/chat/MessagesTimeline.logic.ts` (`" a J5 thread"`) must keep matching
  the label in `packages/shared/src/t3McpToolPresentation.ts`.
  The compact mark on t3-code MCP tool rows and the mobile header is `J5Wordmark`
  (`apps/web/src/j5/branding/`, `apps/mobile/src/j5/branding/`). These are literal edits in upstream
  files, so after an advance run
  `git grep -nE "T3 Code|\bT3\b" -- apps packages native` and rebrand new hits that are
  not listed under the unchanged internals below.
- Branch names: `WORKTREE_BRANCH_PREFIX` in `packages/shared/src/git.ts` and the
  `branchNamePrefix` default in `packages/contracts/src/settings.ts` are `j5code`, where upstream's
  are now `t3`, and fork pull requests check out as `j5code/pr-<n>/…` (`GitManager.ts`,
  `BitbucketApi.ts`). Upstream's flat fallback gives `j5code-<hash>` when a branch named `j5code`
  blocks the namespace. The temporary-branch matcher accepts `j5code`, upstream's `t3/<hash>` and
  `t3-<hash>`, and the legacy `t3code` forms, so worktrees created before the rename can be renamed.
- Sign-in return links: `packages/shared/src/providerAuthReturnUrl.ts` and `codexAuthHandoff.ts`
  use the `J5_BRANDING` desktop schemes where upstream hard-codes `t3code` and `t3code-dev`.
  J5 has no hosted client, so upstream's `https://app.t3.codes` return origin is dropped. The
  Codex sign-in pages (`apps/server/src/provider/CodexAuthCallbackPage.ts`,
  `packages/shared/src/codexAuthCallback.ts`) name J5 Code (upstream deleted
  `provider/CodexAuthCallback.ts` at v0.1.7), and the `agent_name_hint` sent in
  ChatGPT sign-in (`CodexChatGptAuth.ts`) is "J5 Code": ChatGPT may show it to the person, so it
  is a branding matter (Jackson's 2026-10-09 ruling).
- Privacy: `PRIVACY_POLICY_URL` in `apps/web/src/legalLinks.ts` is `https://j5.codes/privacy-policy`,
  and the Welcome page's telemetry sentence names J5 Code (`WelcomePage.tsx`, upstream's single
  page in place of `WelcomeWizard.tsx` since v0.1.11), as does its "Welcome to J5 Code" heading.
- Things J5 writes into a person's repository or folders: the stack-rebase committer in
  `apps/server/src/pullRequest/githubStackRebase.ts` ("J5 Code" `<noreply@j5.codes>`, confirmed by the
  maintainer) and the readme
  line in `apps/server/src/project/ManagedProjectFolders.ts` ("Created in J5 Code").
- Managed policy (upstream's administrator policy, v0.1.7; register D19), so a T3 Code policy on
  the machine never governs J5: the policy file in `packages/shared/src/managedPolicyFile.ts`
  (`/etc/j5code/policy.json`, `/Library/Application Support/J5Code/policy.json`,
  `C:\Program Files\J5Code\policy.json`), the macOS managed preferences
  `/Library/Managed Preferences/codes.jackson.j5code.plist`, the Windows registry key
  `SOFTWARE\Policies\JacksonCodes\J5Code`; the templates `j5 policy` writes
  (`apps/server/src/cli/policy.ts`, `apps/server/src/policy/policyTemplates.ts`): `j5code.admx`,
  `en-US/j5code.adml` and `j5code.mobileconfig`, the ADMX namespace
  `JacksonCodes.Policies.J5Code` with prefix `j5code` and category `J5Code`, and the profile's
  `codes.jackson.j5code.policy` payload identifiers; and the policy messages in
  `apps/desktop/src/updates/`.
- `j5 service protect`'s systemd drop-in, `90-j5code-protect.conf`
  (`apps/server/src/cloud/serviceProtection.ts`), so it never overwrites an installed T3 Code's.
- Compile caches: the CLI's in `apps/server/src/cliCompileCache.ts` and the desktop's prepared
  server cache in `apps/desktop/src/compileCache.ts` both live under a `j5code` directory.
- Universal links: `apps/web/public/.well-known/apple-app-site-association.json` lists J5's iOS app
  ids (team `46A73QH3S8`, `codes.jackson.j5code` and its `.preview` and `.dev` suffixes) for
  `/threads/*`, and `assetlinks.json` is empty, since no Android fingerprint is known. J5's mobile
  app claims no web domain (`app.config.ts` drops upstream's `applinks:app.t3.codes` and its
  Android intent filters; FORK.md case 76).
- The GitHub star prompt (`apps/web/src/components/GitHubStarPrompt.tsx`) stars and links
  `Jacksondr5/j5code` and its toast says J5 Code (register D25). Its `t3code:github-star-prompt:*`
  storage keys stay, as storage keys do.
- Desktop startup recovery (`apps/desktop/src/app/DesktopStartupRecovery.ts`) links to
  `https://github.com/Jacksondr5/j5code/releases` (register D20).
- The device instructions' heading, "J5 Code devices", in
  `packages/provider-core/src/server/orchestrationInstructions.ts` (FORK.md case 8).
- Translations (v0.1.11): upstream's web, mobile and desktop catalogs key each string by its
  English text, so a rebranded string gets a new key. Rebrand the literal inside `gt()`, `msg()` or
  `<T>`; where upstream already passes the name as a variable (`{ product: "T3 Code" }`), change
  only the value, which keeps the key. Leave `$context` strings alone. After `vp run
  i18n:generate`, `node scripts/j5/rekey-branded-translations.ts` gives each rebranded key
  upstream's translations with T3 swapped for J5, keeping T3 Connect, T3 Chat and `T3CODE_` names
  (Jackson's decision A2 of 2026-11-22; FORK.md "Advancing"). J5's own screens are translated
  like upstream's, and "J5 Code" is a proper noun to the untranslated-copy rule (FORK.md case
  129).
- Copy upstream added at v0.1.11 that a person reads:
  - the web tab title, stamped into `index.html` by `apps/web/vite.config.ts` from
    `J5_BRANDING.desktop.baseName`, where upstream's passes "T3 Code";
  - the desktop's update dialogs (`apps/desktop/src/window/DesktopApplicationMenu.ts`), the
    in-app browser's certificate and approval messages (`apps/desktop/src/preview/BrowserSession.ts`)
    and the bootstrap dialogs in `apps/desktop/src/app/DesktopApp.ts`, with their desktop catalog
    entries;
  - the screen reader's message author, `MESSAGE_AUTHOR = APP_BASE_NAME`, in
    `apps/web/src/components/chat/turnDetailAnnouncement.ts`;
  - the managed-policy and Full Disk Access labels in `packages/client-runtime/src/contractLabels.ts`;
  - the "J5 home" and `J5CODE_HOME` in `apps/server/src/project/ManagedProjectFolders.ts`'s
    No project refusal;
  - mobile: the home screen's "J5 Code, Threads" label (`features/home/HomeRouteScreen.tsx`), the
    workspace titles in `features/layout/workspace/` (`WorkspaceRootScreen.tsx`,
    `WorkspaceListHeader.android.tsx`, `ListSearchToolbar.android.tsx`), and the product name
    passed to the voice settings (`SettingsVoiceRouteScreen.tsx`, `VoiceModelSection.tsx`).
- Names J5 hands to other services or the OS (v0.1.11): the Poke and claude.ai connector
  names in `apps/web/src/components/mcp/mcpApps.ts` (`J5%20Code`), the `--who=J5 Code` that
  `systemd-inhibit --list` shows (`apps/server/src/background/KeepAwake.ts`), and the iOS Agent
  Activity widget's deep link (`apps/mobile/src/widgets/AgentActivityWidget.tsx`), which opens
  the production `j5code://` scheme every build accepts, where upstream's opens `t3code://`.
  Also the MCP server's `name`, "J5 Code" (`layerMcpTransport` in `apps/server/src/mcp/McpHttpServer.ts`),
  which an MCP client may show, while its `t3-code` key stays (see the unchanged internals).
- The web app's install name: `apps/web/public/manifest.webmanifest`'s `name` and `short_name` are
  "J5 Code" (they were "T3 Code" until v0.1.11). Its icons and upstream's new web install icons
  (`apps/web/public/icon-*.png`, `assets/*/…-web-icon-*`) are still renders of upstream's icon
  sources; J5's can follow with the next icon export.
- The dev runner's `--home-dir` help ("Explicit J5 Code data directory…") in `scripts/dev-runner.ts`.
- Agent-facing text upstream added at v0.1.11: the sender note
  `withMessageSenderNote` puts before an agent's, a scheduled task's or a tool's message
  (`packages/contracts/src/orchestrationV2.ts`: "J5 Code: the agent in J5 thread …", left off J5's
  enveloped deliveries, FORK.md case 130) and the Codex replay fixture that records it
  (`delegated_task_status`, FORK.md "Advancing"); the theme guide (`THEME_GUIDE` in
  `packages/shared/src/themeCss.ts`) and the theme, issue and `tool_search` tool descriptions
  under `apps/server/src/mcp/toolkits/`; the pull-request watch's text to agents in
  `apps/server/src/orchestration-v2/pullRequestWatch.ts` ("J5 Code wakes you", "J5 Code stopped
  watching it"); and the tool labels' translation tables, `packages/shared/src/t3McpToolPresentationCopy.ts`
  and `packages/client-runtime/src/work-log/t3ToolSentences.ts`, keyed by "J5 thread" to match
  `t3McpToolPresentation.ts`.
- New upstream files: the list above names only known sites. On every advance, also grep the files
  upstream added since the old pin for `t3code`, `T3 Code`, `.t3`, `T3CODE_HOME`, `pingdotgg`,
  `t3.codes/install`, and `npx t3`, then rebrand identity sites and user-visible copy, and leave the
  deliberate internals below unchanged.

## Deliberately unchanged upstream internals

- The `T3CODE_*` environment variables other than the base-directory override, which is `J5CODE_HOME`. An ambient `T3CODE_HOME` is ignored, and a linked worktree's dev state lives in `<worktree>/.j5code`, so J5 never shares state with an installed T3 Code (FORK.md case 25).
- Internal workspace/package names such as `@t3tools/*`, `t3`, and upstream lint rule names. The
  release archive keeps its `t3-<version>-<platform>` file name (its executable is `j5`, FORK.md
  case 50); the installer's other environment names (`T3CODE_CHANNEL`, `T3CODE_VERSION`,
  `T3CODE_INSTALL_BIN_DIR`, `T3CODE_RELEASE_BASE_URL`), `T3CODE_CLI_PATH`, the
  `T3_BOOT_SERVICE_UNIT` key, and the `__service-launcher` subcommand stay upstream's.
- Database schema names, storage keys, internal CLI flags, and code identifiers, including the
  `"t3code"` message attribution value (`packages/client-runtime/src/userMessage.ts`), the
  `application/x-t3code-*` drag types, the desktop's `--t3code-preview-passkey-bridge` argument and
  `t3codeWebAuthn` field, and the `app.t3.context-fragment` clipboard type.
- The GitHub and GitCafe API `user-agent: t3code` headers.
- Upstream's documentation, `docs/user/` included: it stays as upstream wrote it, "T3 Code", the
  `t3` command and T3 Code's paths and links with it, which marks what is upstream's and what is
  J5's for the agents that read it. Where J5 differs, `docs/j5/user/t3-code-guides.md` says so, and
  `docs/j5/user/install.md` and `telemetry.md` replace upstream's pages for J5 users.
- "T3 Connect", "T3 Account" and "T3 Chat": upstream's hosted relay, sign-in and the hosted
  account linked through it, named as upstream names them wherever they appear, along with
  `infra/relay` and the relay's `T3-Mode-Limit` header.
- "T3 Code for GitHub" (`packages/source-control-github/src/shared/definition.ts` `appName`):
  upstream's GitHub App sign-in, which is off in J5. It turns on only when a server is given
  `T3CODE_GITHUB_APP_CLIENT_ID` (`GitHubAppSignIn.ts`), and no J5 build or workflow sets it, so
  web's and mobile's source control settings show no row for it. A server pointed at upstream's
  app has the person authorize upstream's app under that name, so the name stays.
- The Windows installer's running-app check (`apps/desktop/resources/installer.nsh`
  `customAppRunningMessages`) matches upstream's channel names; J5's never match, so it falls back
  to `${PRODUCT_NAME}`, which is J5's.
- The `t3-code` MCP server key (the server's `name` an MCP client is told, in `McpHttpServer.ts`,
  is "J5 Code" since v0.1.11; see the audit sites), the Codex
  client info ("T3 Code", `CODEX_CLIENT_NAME` in `apps/server/src/provider/CodexProvider.ts`),
  and the Muse client info (`t3_code` / "T3 Code", `packages/provider-muse`): protocol identity
  that tool names, aliases (`t3McpToolPresentation.ts`) and recorded provider fixtures depend on.
- Telemetry service names (`t3code-server`, `t3code-desktop`, `t3code-mobile`).
- Strings inside native modules under `apps/mobile/modules/` (for example "T3 Code" in the
  composer editor's Kotlin). J5 adds no native code (FORK.md, mobile seams), so they are left
  as upstream's.
- Linux packaging metadata, which J5 doesn't build: the `.deb` identity strings in
  `scripts/build-desktop-artifact.ts` (maintainer, description, `/usr/share/doc/t3code`) and
  `apps/desktop/resources/linux/com.t3tools.t3code.metainfo.xml`.
- Upstream's leftovers J5 has no use for: `resolveServerInstallation` in `cli/invocation.ts` still
  looks for an npm-global `t3` package, which never matches a J5 install; the AppArmor profile
  path keeps its `t3-` name (`preview/PreviewBrowserHost.ts`); and
  `apps/desktop/src/app/DesktopLegacyLocalStorage.ts` names T3 Code's V1 profile folders
  (FORK.md case 25).
- `apps/web/src/components/settings/MobileAppSettingsRow.tsx` still holds T3 Code's App Store and
  Google Play links; J5 hides the row (FORK.md case 77).
- Upstream's npm launcher, which J5 doesn't publish (`scripts/npm-launcher/`,
  `scripts/build-npm-launcher.ts`), and its Play Store APK mirror (`.github/scripts/mirror-play-apk.cjs`).
- The peer-link protocol names upstream's linked environments use: the sign-in redirect
  `http://127.0.0.1/t3code-peer-link` (`apps/server/src/peer/PeerLinks.ts`) and the MCP client
  name `t3code-peer` (`PeerMcpClient.ts`). They are protocol identity shared with the server at the
  other end of a link, which may be an upstream T3 Code server, and no person reads them.
- The SSH tunnel's `~/.t3/ssh-launch` bookkeeping in `packages/ssh/src/tunnel.ts` (#339; FORK.md
  case 15): since v0.1.11 the launch lock and the sibling-record scans read it there rather than
  under the J5 home, and the port-takeover scan skips records whose runner is not under
  `/.j5code/runtime/`. Upstream's `REMOTE_ENSURE_T3_HOME_SCRIPT`, which repairs a dangling `~/.t3`
  link, stays for the same reason. The messages of that path keep "T3": "Remote T3 server is still
  running…", the "T3 server launch" lock messages and "A T3 server or boot service holds…"; the
  others say "Remote J5 server".
- The ACP client info every ACP agent receives, `{ name: "t3-code" }`
  (`packages/provider-acp/src/server/adapter.ts`), Antigravity's included: protocol identity, like
  the MCP server key.
- Upstream's mobile `components/T3Wordmark.tsx`, which nothing renders since the header draws
  `J5Wordmark` (listed in `knip.jsonc`, FORK.md case 95).
- The Welcome page's phone section (`WelcomePage.tsx`), which offers T3 Code's store app over T3
  Connect: J5 hides it (FORK.md case 92) and leaves its copy and `MOBILE_APP_URL` as upstream's.
- Mobile's crash-report sentence in `features/diagnostics/SettingsDiagnosticsRouteScreen.tsx`,
  which says reports go to "the T3 Code team": the setting shows only when a relay URL is
  configured (`crashReportingAvailable`), and no J5 build sets one.
- Upstream's `AGENTS.md` line that points auditors at `SECURITY.md` is not ported, and the file is
  deleted (see the audit sites).
- `t3.json`, its schema URL, the `refs/t3code/*` hidden refs, upstream's `README.md`,
  `packaging/aur`, the Linux capture helper identities, the iOS widget's `T3Mark` image
  asset, and developer scripts under `scripts/` and `apps/server/scripts/`.

## Cloud and update posture

- Desktop publishing is configured only when `T3CODE_DESKTOP_UPDATE_REPOSITORY` or
  `GITHUB_REPOSITORY` is supplied; the fork does not hard-code an upstream update repository.
- Mobile Expo updates are disabled until Jackson configures J5-owned update infrastructure.
- Mobile builds use the J5-owned Expo project `@jacksondr5/j5-code`, defined in
  `scripts/lib/j5-branding.ts`; `apps/mobile/app.config.ts` takes its owner from there, where
  upstream's names `pingdotgg`. `apps/mobile/eas.json` targets Apple team `46A73QH3S8`
  and App Store Connect app `6809314460`; preserve these fork destinations during pin advances.
  See [iOS distribution](docs/j5/runbooks/mobile-distribution.md).
- Clerk and relay remain optional and use the upstream `T3CODE_*` / `EXPO_PUBLIC_*`
  configuration names. No J5 relay or sign-in endpoints are provisioned by the build setup.
- Product usage telemetry reports to J5's own PostHog project (US region): the default
  `T3CODE_POSTHOG_KEY` in `apps/server/src/telemetry/AnalyticsService.ts` is J5's project token,
  not upstream's, and the default `T3CODE_POSTHOG_HOST` is PostHog's US host, `https://us.i.posthog.com`,
  where upstream's is its own relay, `https://ingest.t3.codes` (FORK.md case 86; a test pins it). Events,
  identifiers and the `T3CODE_TELEMETRY_ENABLED=false` opt-out are upstream's, unchanged. J5's release
  workflows stamp each build's `T3CODE_TELEMETRY_CHANNEL`, which upstream's set only in its own
  repository. Keep J5's token and host when an upstream advance touches those defaults.
  Dev servers started by `scripts/dev-runner.ts` send nothing unless started with
  `T3CODE_TELEMETRY_ENABLED=true` (upstream's default since v0.1.3), and then report to a second
  project, "J5 Code Dev" (`scripts/lib/j5-dev-telemetry.ts`).

## 2026-09-06 verification boundary

The pin advance rechecked identity/configuration with focused tests and exercised web/server
home isolation in disposable state. Subsequently, the [weekly full build](https://github.com/Jacksondr5/j5code/actions/runs/34064485547)
at source `f8ba1a653f986835d3e5d0584648cc686f16ceb6` built the Apple Silicon desktop
artifact, mounted its DMG read-only, and verified `J5 Code`, `codes.jackson.j5code`, and its
strict ad-hoc signature. That proves packaged identity and signing at that source, not desktop
interaction or packaged-app execution. Mobile native builds/interaction and second-machine,
relay or tunnel acceptance were not performed in this advance. The older native check below
is historical evidence.

## 2026-08-15 empirical isolation check

Installed T3 Code (Alpha) and J5 Code (Dev) ran concurrently on macOS:

| App             | Bundle ID                         | Runtime state    | App Support                  |
| --------------- | --------------------------------- | ---------------- | ---------------------------- |
| T3 Code (Alpha) | `com.t3tools.t3code`              | `~/.t3/userdata` | `t3code` / `T3 Code (Alpha)` |
| J5 Code (Dev)   | `codes.jackson.j5code.dev.j5code` | `~/.j5code/dev`  | `j5code-dev`                 |

The J5 backend logged `~/.j5code/dev/logs`, created `~/.j5code/dev/state.sqlite`, registered the
`j5code-dev` renderer scheme, and listened on its test-only port while T3 remained on its existing
paths. The generated J5 test state was moved intact to `/tmp/j5code-t3-verify.ZuaG9H` after shutdown.
