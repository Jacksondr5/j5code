# Install J5 Code

J5 Code runs coding agents on your computer and lets you control them from its
desktop or web app. Set up the machine where the agents will work first. You need
an installed, authenticated [provider](../../user/install.md#providers) before
starting a thread; you can launch J5 Code and configure providers afterwards.

J5 Code is built on T3 Code and installs separately from it. T3 Code's install
guide, `t3.codes/install.sh`, and packages named T3 Code install upstream T3 Code,
not J5 Code.

## Command line

J5 Code publishes a self-contained server for macOS (Apple silicon), Linux x64
and Windows x64. It needs no Node.js or npm:

```bash
curl -fsSL https://github.com/Jacksondr5/j5code/releases/latest/download/install.sh | sh
```

This puts `j5` in `~/.local/bin` and keeps downloaded versions and your data in
`~/.j5code` (set `J5CODE_HOME` to use another directory). If `~/.local/bin` isn't
on your `PATH`, the installer adds one line to your shell's startup file (zsh,
bash on Linux, or fish) that puts the directory at the end of `PATH`, so `j5` works
in new terminals. `j5 uninstall` removes that line, and the line and
`~/.local/bin` link the desktop app added. For other shells, including bash on
macOS, the installer tells you to add the directory to your `PATH` yourself. To
keep the installer away from your startup files, set `J5CODE_NO_MODIFY_PATH=1`
when you run it; it prints the command that adds the line instead. Set
`T3CODE_CHANNEL=nightly` to install the nightly train, or `T3CODE_VERSION` to pin an
exact version.

On Windows x64, install it from PowerShell instead:

```powershell
irm https://github.com/Jacksondr5/j5code/releases/latest/download/install.ps1 | iex
```

This puts `j5.cmd` in `~\.local\bin` and keeps downloaded versions and your data
in `~\.j5code`. If `~\.local\bin` isn't on your `PATH`, the installer says so; add
it yourself. To keep the server running, run `j5 service install`: it starts when
you sign in, as the `j5code-<domain>-<user name>` task in Task Scheduler. The
Windows service is new and hasn't been tried on a Windows machine yet; if it gives
you trouble, run `j5` or `j5 serve` when you want the server up.

Upgrading a server that was installed from npm (`@jacksondr5/j5code` 0.0.43 or
earlier)? Follow [Migrating to release archives](./migrating-to-release-archives.md)
once; later updates use `j5 update`.

| Task                                  | Command                                                                          |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| Start the server and open the web app | `j5`                                                                             |
| Start the server without a browser    | `j5 serve`                                                                       |
| Keep it running in the background     | `j5 service install` ([details](../../user/background-service.md))               |
| Move to the newest release            | `j5 update`                                                                      |
| Reclaim database space                | `j5 doctor` ([details](../../user/background-service.md#reclaim-database-space)) |
| Remove it again                       | `j5 uninstall`                                                                   |

Run `j5 --help` for the full reference. To start in a new working
directory, use an explicit path such as `j5 ./my-project`. A bare directory name
is accepted only if it already exists.

If `j5` or `j5 start` reports an already running server, connect to that server
instead. Stop it before starting a replacement, or use a different `--base-dir`
for an independent server.

### Other platforms

There is no `j5` executable for Intel Macs or Linux on ARM. To run a
server there, build it from source with `vp`, which provides the Node version it needs
([Install vp](https://github.com/Jacksondr5/j5code#install-vp)):

```bash
git clone https://github.com/Jacksondr5/j5code
cd j5code && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

`j5 update` and the background service do not apply to a server run this way;
update it with `git pull` and a rebuild.

## Desktop app

Download the macOS (Apple silicon) or Windows x64 app from
[GitHub Releases](https://github.com/Jacksondr5/j5code/releases). The Windows app
is in beta and isn't code-signed yet, so Windows warns before it runs it. J5 Code
publishes no desktop build for other platforms and no package-manager listing;
`winget`, Homebrew, and AUR packages named T3 Code install upstream T3 Code.

Agents and terminals the app runs can use the `j5` command without any setup: the
app keeps a launcher for its built-in CLI at `~/.j5code/bin/j5` and gives them that
directory. The app changes your shell startup files only when you ask.

### The `j5` command

The desktop app includes the `j5` command-line tool. A new install sets it up on
first launch; after an update, or any time, choose **Install** next to
**j5 command** in **Settings → About**. On macOS it adds a `j5` link in
`~/.local/bin` (or `~/bin`); on Windows it adds the app's command folder to your
`PATH`. Open a new terminal afterwards. If the folder isn't on your `PATH`,
**Add to PATH** on the Welcome page or in **Settings → About** adds one line to
your shell's startup file, marked as J5 Code's like the command-line installer's
line, so `j5 uninstall` removes it. **Remove** takes the command off, and the app doesn't
add it again. If you already have another `j5`, such as one from the command-line
installer, it stays as it is.

### Open a project from a terminal

With the desktop app already running on the same machine:

```bash
j5 app
```

This opens a new thread for the current directory, adding the project if needed.
Pass a path, such as `j5 app ../my-project`, to open another directory. It requires
the desktop app, so a standalone server or an SSH session is not enough. If the
command cannot reach the app, start or update the desktop app and try again.

## Mobile app

J5 Code has no app in the App Store or Google Play. The store apps, TestFlight
builds, and Android betas in T3 Code's guide are T3 Code's.

## Next steps

T3 Code's guides cover the rest of J5 Code; [Using T3 Code's guides](./t3-code-guides.md)
lists where J5 Code differs from them.

- [Providers](../../user/install.md#providers): install and sign in to the agents you use.
- [Working with threads](../../user/thread-sidebar.md): start tasks and organize parallel work.
- [Remote access](../../user/remote-access.md): connect from another device.
- [Running in the background](../../user/background-service.md): keep a host available.
- [Updating](../../user/updating.md): update the app and connected servers.
