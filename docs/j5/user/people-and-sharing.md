# People and sharing

Several people can use one server. Sharing is done from the web and desktop apps; the mobile app
does not share, leave or rename. Each person has a name, a level at the server, a project or a
thread, and the devices paired as them.

- **Viewer** reads what they were given and changes nothing.
- **Collaborator** writes to its agents, answers their prompts, steers and stops them, and uses
  terminals, files and git there. They do not configure the server, share it, or archive or delete
  threads.
- **Owner**, for the whole server only, also configures and shares it. A server can have several.

Anyone who can write to an agent can have it do anything it can do on the server's machine. Share
writing only with people you trust.

## Sharing

An Owner shares a thread from its menu, its header or its details panel, and a project or the whole
server from **Settings → People → Share…**. The Share dialog lists who already reaches the thing.
Change or remove a level there; a level held through a wider scope is changed at that scope.

To bring someone in, make a link. **Add a person** makes a link for one person and one device, at
any level, under the name you type for them. Typing the name of someone already on the server
gives them the level directly, with no link; if they already reach the thing at that level, the
link pairs one more device as them. **Anyone with the link** makes a link many people can open, as
Viewers. A link lasts an hour, a day, seven days or thirty days. Copy a link again, or revoke it, from the dialog or from People
until it expires or is used. Revoking it stops new people joining and removes no one.

The link opens on the server itself, by an address the server is already reachable at. Whoever
opens it confirms or types their name.

To add your own phone or laptop, type your own name under **Add a person** and open the link on that
device.

## Pairing a device from the terminal

On the server's machine, an Owner runs `j5 pair` to pair one more device of their own:

```bash
j5 pair --email "<email>"
j5 pair --person "<name>"
```

- If you have a J5 Connect account, give its verified email with `--email`.
- If you have no account, give your name on the server with `--person`.

The link pairs a device as you, an Owner. `j5 pair` never adds a person. It never makes a link for
anyone who isn't an Owner. To bring someone else in, share from **Settings → People**.

When the email or the name doesn't match exactly one Owner, `j5 pair` makes no link. It lists the
Owners and how to choose each one. It does the same when you give neither flag. The command says
what it did. Add `--tailscale` to pair through your tailnet, as for any pairing link.

A device paired this way has no sign-in, so leaving J5 Connect doesn't end it. Suspending you
refuses it, and removing you ends it.

`--scope` narrows what the device may do. Without it, the device holds everything an Owner holds.

`j5 auth pairing create` without `--person` makes a link for one more device of the server's first
owner. Whoever opens it uses the server as the first owner, so hand it to no one else.

## People

**Settings → People** lists everyone on a server you own, with their levels and devices, and the
links in force. Use the picker to choose among your servers. Revoke a device paired with the wrong
link, then pair it again with the right one.

To give someone who reaches a thread or a project more of the server, open the **…** menu on their
row and make them their highest level on another project or the whole server. What they held
before stays; remove it from their row if you no longer need it.

On a server you do not own, People shows only you. Rename yourself there, or with **Change your
name** in the command palette, and leave a project or the server you hold. Leave a thread from its
menu.

## When a device is asked your name

A server asks the first owner what people and agents on it should call them before their first
device uses it. On the mobile app you can also choose **Remove this server** to forget it on that
phone.

A device paired before every link belonged to someone may be one the server cannot place. It shows
nothing there, and asks to be paired again: open a new pairing link on it, made on the server's own
machine or in an Owner's Connections settings. **Not now** puts this off until the page reloads or
the app next starts.

## What changes for people who are not Owners

Settings shows only General, Appearance, SnapShots, Open-source licenses and People to someone who
owns no connected server. On the mobile app it shows the pages about the phone itself: its look,
language and input, its servers, notifications and About. A Collaborator also sees **Voice**, to
turn on voice input for their own device; only an Owner can change its key or models. A New thread,
a fork or a new project is offered only where the person may start one.

When a person's level changes, each of their devices reconnects once with the new level, the
mobile app and web or desktop where that server was added as another environment included. A device
that was offline longer than its session lasts is paired again with a new link. Someone who has
lost everything they were given sees "Nothing is shared with you" until an Owner shares something
again.
