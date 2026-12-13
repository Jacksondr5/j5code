# People and sharing

Several people can use one server. Each person has a name, a level, and the devices they use. A
level covers the whole server, a project or a thread. Sharing is done from the web and desktop apps.
The mobile app doesn't share, leave or rename.

Sharing needs a J5 Connect, the service people sign in with. [J5 Connect](j5-connect.md) covers
joining one, signing in, the waiting room and suspension.

## Levels

- **Viewer** reads what they were given, and changes nothing.
- **Collaborator** works with the agents they reach. A Collaborator:
  - writes to those agents;
  - answers their prompts, including [Agent feedback](./telemetry.md#agent-feedback) requests;
  - steers and stops them;
  - uses terminals, files and git there, including adding a repository to a task folder.

  A Collaborator on the whole server can run and edit workflows once an Owner enables them.

  A Collaborator doesn't configure the server or share it. A Collaborator doesn't archive threads.
  The only threads a Collaborator deletes are side chats of threads they can write to.

- **Owner** also configures the server and shares it. Only Owners approve worktree layout
  commands from `t3.json` and view threads through a link to another server. Owner is given only
  for the whole server. A server can have several Owners.

Anyone who can write to an agent can have it do anything it can do on the server's machine. Share
writing only with people you trust.

## Sharing

An Owner shares a thread from its menu or its details panel. An Owner shares a project
or the whole server from **Settings → People → Share…**.

The Share dialog lists who already reaches what you're sharing. Change or remove a level there. A
level someone holds through a wider scope is changed at that scope.

On a server that hasn't joined a J5 Connect:

- each place you would share says to join one instead;
- no one can be given a level, or a higher one;
- people who came in by a link, before sharing needed a J5 Connect, keep their devices.

## Invitations

An invitation brings a new person in. Make one from the Share dialog.

- **Add a person** makes an invitation for one person, as a Viewer or Collaborator. When you share
  the whole server, it can also make them an Owner. It works once. You can give it
  a label to remind you who it's for. Only Owners see the label.
- **Anyone with the link** makes an invitation many people can use, as Viewers.

An invitation lasts an hour, a day, seven days or thirty days. Seven days is the default.

You copy an invitation again, or revoke it, in the Share dialog. You can do the same under
**Settings → People → Invitations**. How long you can do so depends on the invitation:

- You can copy or revoke an invitation for one person until it expires or is used.
- You can copy or revoke an invitation for many until it expires or you revoke it.

Revoking an invitation stops new people joining with it. It removes no one. Deleting the thread or
project an invitation opens ends the invitation too.

Whoever opens an invitation signs in at the server's J5 Connect. Their name comes from their
account. [J5 Connect](j5-connect.md#invitations) says what they see.

An invitation never changes the access of someone already on the server. Give them more from their
row on the People page instead ([details](#giving-someone-more-access)).

## Giving someone more access

To give someone more of the server, open the menu on their row in **Settings → People**.
Choose a project or the whole server. They get it at the highest level they already hold. When they
hold no level, you choose one there. What they held before stays. Remove it from their row if you no
longer need it.

Before you raise someone to Collaborator or Owner, a warning says they can have an agent do
anything. Their devices reconnect once with the new level, as they do for any change of level.

## The People page

**Settings → People** lists everyone on a server you own. Use the picker to choose among your
servers. The page shows:

- people waiting to be let in, when there are any
  ([the waiting room](j5-connect.md#the-waiting-room));
- each person, with their levels, their sign-in and their devices;
- the invitations in force;
- the server's J5 Connect, under **Sign-in**, where an Owner joins, switches or leaves.

Open a person's row for the details. From there, an Owner can:

- change or remove a level;
- revoke a device.

To remove a person's sign-in ([details](j5-connect.md#removing-a-sign-in)), or the person, use the
menu on their row. Removing a person ends every one of their devices at once. Their messages stay in
the threads they wrote in, under the name they had then. The first owner, who set up the server,
can't be removed or lowered.

Revoke a device that is paired as the wrong person. Then get it back in as the right person, the way
you add [a new device](#your-own-devices).

On a server you don't own, People shows only your own row. From there you can:

- add a sign-in ([details](j5-connect.md#adding-a-sign-in-to-yourself));
- rename yourself, if you have no account;
- leave a project or the server.

People also shows who reaches each project you reach.

## Names

A person with a sign-in is named by their account. Nobody renames them in J5, not even an Owner. To
change the name, change it with the identity provider. The new name shows within about an hour, or
at their next sign-in.

A person with no sign-in has a local name.

- They rename themselves from their row on the People page, or with **Change your name** in the
  command palette.
- An Owner renames them from their row.
- When they add a sign-in, the account's name replaces the local name.
- When their sign-in is removed, or the server leaves its J5 Connect, they keep the last name their
  account gave.

Two people can have the same name. Hover over or tap a person to see their account's verified
email.

## Leaving a thread, project or server

Leave a thread from its menu. Leave a project or the server from your own row on the People page.
What you left goes from your view. To come back, you need an Owner to give you a level again.

## Your own devices

On a server that has joined a J5 Connect, [sign in](j5-connect.md#signing-in) on each new device
once you have a sign-in. If you came in before the server joined, first
[add a sign-in](j5-connect.md#adding-a-sign-in-to-yourself).

An Owner can also pair one more of their own devices without signing in:

- open a pairing link from **Settings → Sharing & access** on the new device;
- run `j5 pair` on the server's own machine ([details](#pairing-a-device-from-the-terminal)).

Both pair the device as you. While you're suspended, a device paired either way is refused. A
device paired from a link in Settings takes the sign-in of the device that made the link, if that
device has one.

On a server with no J5 Connect, an Owner pairs further devices of their own from **Settings →
Sharing & access**.

## Pairing a device from the terminal

On the server's machine, an Owner runs `j5 pair` to pair one more device of their own:

```bash
j5 pair --email "<email>"
j5 pair --person "<name>"
```

- If you have a J5 Connect account, give its verified email with `--email`.
- If you have no account, give your name on the server with `--person`.

The link pairs a device as you, an Owner. `j5 pair` never adds a person. It never makes a link for
anyone who isn't an Owner. To bring someone else in, invite them.

`j5 pair` makes no link in each of these cases:

- the email matches no Owner's account, or more than one;
- the name matches no Owner without an account, or more than one;
- you give both flags, or neither.

In each case, `j5 pair` lists the Owners and how to choose each one.

`j5 pair` says what it did. Add `--tailscale` to pair through your tailnet, as for any pairing link.

A device paired this way has no sign-in, so leaving a J5 Connect doesn't end it. If you're
removed, the device is ended.

`--scope` narrows what the device may do. Without it, the device holds everything an Owner holds.

`j5 auth pairing create` without `--person` makes a link for one more device of the server's first
owner. Whoever opens it uses the server as the first owner, so hand it to no one else.

## What changes for people who are not Owners

Someone who owns no connected server sees fewer Settings pages:

- On web and desktop, Settings shows only General, Appearance, SnapShots, Open-source licenses and
  People.
- On the mobile app, Settings shows the pages about the phone itself: its look, language and
  input, its servers, notifications and About.
- A Collaborator also sees **Voice**, to turn on voice input for their own device. Only an Owner
  can change the key or models for voice input.

A new thread, a fork or a new project is offered only where the person may start one.

When a person's level changes, each of their devices reconnects once with the new level. That
includes the mobile app, and web or desktop where that server was added as another environment. A
device that was offline longer than its session lasts asks you to get in again. Get in the way you
add [a new device](#your-own-devices).

Someone who has lost everything they were given sees "Nothing is shared with you" until an Owner
gives them a level again.

## When a device is asked your name

Before the server is first used, it asks the first owner what people and agents should call them.
On the mobile app you can also choose **Remove this server** to forget it on that phone.

A device paired before every link belonged to someone may be one the server can't place. It shows
nothing there, and asks to be paired again. Open a new pairing link on it, made on the server's own
machine or in an Owner's **Settings → Sharing & access**. **Not now** puts this off until the
page reloads or the app next starts.
