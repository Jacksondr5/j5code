# J5 Connect

J5 Connect is the service people sign in with to reach a server you share. A J5 Connect hands the
sign-in to an identity provider, such as your company's, GitHub or Google. J5 Connect keeps no
passwords.

You need a J5 Connect only to share. A server you use on your own works without one. Once your
server joins a J5 Connect, you bring people in with invitations. Each person signs in on each of
their devices. [People and sharing](people-and-sharing.md) covers levels, invitations and the
People page.

There are two kinds of J5 Connect:

- **The public J5 Connect**, at `connect.j5.codes`. For now, only accounts on its allow-list can
  add a server.
- **A company's own J5 Connect**, which signs people in with the company's identity provider. The
  company decides which accounts can add servers.

Whoever runs a J5 Connect can sign in as anyone on the servers that join it. Join only a J5
Connect you trust.

## Joining

Only an Owner joins a server to a J5 Connect. Join from **Settings → People → Sign-in** on the web
or desktop app.

1. Open the server at its own address, or on the server's own machine. Joining doesn't work over
   SSH or a relay.
2. Keep the public J5 Connect's address, or enter your company's.
3. Choose **Sign in to join**, and sign in at the J5 Connect.

When the J5 Connect lets your account add servers, the server is joined. When it joins, the
server registers these addresses for sign-in:

- the server's own loopback address;
- the LAN and tailnet addresses the server advertises;
- the address you joined from.

Any other hostname, such as a reverse proxy's, isn't registered unless you joined from it. An
address added later isn't registered.

From then on:

- your account is your sign-in on the server;
- your name on the server is the name your account gives;
- you sign in on your other devices, with no link.

When the J5 Connect doesn't let your account add servers, nothing changes. Settings names the J5
Connect that refused. Ask whoever runs it to let your account add servers.

A server joins one J5 Connect at a time.

## Signing in

Every device gets in the same way: you sign in on it. A browser, the desktop app and the mobile
app all work alike. Sign in on as many devices as you like.

- **In a browser,** open the server's address and sign in.
- **In the desktop app,** add the server and enter its address. Choose to sign in instead of
  pairing. Your browser opens for the sign-in. The browser then hands you back to the app.
- **In the mobile app,** add the server and sign in through J5 Connect.

Sign-in works only at the addresses the server registered. At any other address, such as over
SSH, the server asks you to open it at its own address.

The server asks your J5 Connect for your name. Your name follows your account. To change it,
change it with your identity provider. The new name reaches the server within about an hour, or at
your next sign-in. A J5 Connect that gives no name, no verified email and no username can't sign
you in.

## Invitations

An invitation brings you onto a server. The invitation page names the server, what you'll reach,
your level, and the J5 Connect you sign in with. Sign in there and you're in.

- Opening the invitation does nothing by itself. Signing in is what brings you in.
- An invitation is for your first device only. On each further device, sign in at the server's
  address.
- An invitation that was used or has ended says so, and offers no sign-in. Ask an Owner for a new
  one.

An invitation never changes the access of someone already on the server. When you're already on
the server, the page says so, and as whom. Open the server from there. To reach more, ask an Owner.

If you're already on the server and open an invitation for one person, the invitation stays
unused. The person it was meant for can still use it.

If you came in before the server joined a J5 Connect, [add a sign-in](#adding-a-sign-in-to-yourself)
before you use an invitation. Until you do, the server can't tell you from someone new. An
invitation would make you a second person, and an Owner would have to remove the duplicate.

## The waiting room

When you sign in with no invitation, and your account isn't on the server yet, you wait for an
Owner to let you in. Keep the waiting page open. What happens when an Owner lets you in depends on
where you started:

- When you started in a browser, the page opens the server.
- When you started from an app, the page hands you back to that app.

If you close the page, sign in again later.

Every Owner sees your request in their Inbox and under **Settings → People → Waiting to be let
in**. An Owner can answer from the web, desktop or mobile app. The first Owner to answer settles
it for all of them.

- **Let in** makes you a new person. The Owner chooses what you reach and your level. Your name
  comes from your account.
- **Decline** makes no one. You can't ask again with that account for seven days. An invitation
  still works in that time.

A request that nobody answers in seven days runs out. You can ask again right away.

## Adding a sign-in to yourself

People who came in before the server joined a J5 Connect have no sign-in. For now, you add one
yourself:

1. On a device you already use with the server, open the server in the web or desktop app. The
   mobile app has no People page.
2. Open the server at its own address. Adding a sign-in doesn't work over SSH, over a relay, or at
   an address the server didn't register.
3. Open **Settings → People**.
4. On your own row, choose **Add sign-in**, and sign in.

Your account is then your sign-in on the server. No Owner is involved. Your name becomes the name
your account gives. On your next devices, you sign in.

Signing in on a new device first doesn't work. The server can't tell you from someone new, so you
wait to be let in. Add the sign-in from your old device, then sign in on the new one again.

You can't add an account that is already someone else's sign-in.

## Removing a sign-in

An Owner removes a person's sign-in from that person's row in **Settings → People**. An
Owner removes their own sign-in the same way. Removing a sign-in:

- signs out every device that signed in with it, and every device paired from one of those;
- keeps the person on the server, with the same access;
- keeps the person under the last name their account gave.

Devices paired without a sign-in keep working.

If that account signs in again, it waits to be let in, like any new account. A person whose sign-in
was removed can add it back from a device that still works.

## Suspension

The server checks each account with its J5 Connect when the server starts, and every hour after.
No one is suspended sooner than 24 hours after their account was last confirmed. A person is
suspended in two cases:

- The J5 Connect answers a check, but hasn't confirmed the account for 24 hours. For example, the
  account was disabled.
- The J5 Connect hasn't answered 24 hourly checks in a row, and the account hasn't been confirmed
  for 24 hours.

Only checks while the server runs count. Time the server spends asleep or stopped doesn't count.

A suspended person has no access, apart from the first owner's devices described below. Each
device the suspension blocks shows a page that says the account couldn't be confirmed, with a way
to sign in again. The outside agents and other MCP clients they approved are refused too. Nothing
they set up is lost.

While anyone other than the first owner is suspended, every Owner has one Inbox item that lists
them, with a way to remove each one. The first owner can't be removed. The People page marks each
suspended person as suspended, with when their account was last confirmed.

A suspension lifts by itself in each of these cases:

- the J5 Connect confirms the account again;
- the person signs in again;
- an Owner removes the person's sign-in.

Nobody can keep someone suspended. GitHub and Google don't tell the server when someone leaves a
job. To offboard someone, remove them.

A device the first owner paired from the server's own machine is never suspended. The first owner
pairs such a device in one of three ways:

- with the desktop app on the server's own machine;
- with the link the server prints when it starts;
- with `j5 auth pairing create`, run on the server's own machine with no `--person`.

So the server's own machine is always a way back in, even when every Owner is suspended.

## Leaving or switching

An Owner leaves a J5 Connect, or switches to another, from **Settings → People → Sign-in**.
Before you confirm, a warning lists who will be signed out. The warning also counts the waiting
requests and open invitations that end.

Leaving:

- signs out every device that signed in through the J5 Connect, and every device paired from one
  of those;
- keeps the device you left from connected, as yours, with no sign-in;
- ends every waiting request and every open invitation;
- removes every person's sign-in, which lifts every suspension.

Each signed-out device is told why. Nobody is removed. Everyone keeps their level. Each person
keeps the last name their account gave. No one new gets in until the server joins a J5 Connect
again.

After the server joins again, each person [adds a sign-in](#adding-a-sign-in-to-yourself) from a
device that still works. They add it in the web or desktop app, at the server's own address. A
person with no device left signs in and waits. An Owner can only let them in as a new person.

Switching starts by signing in at the new J5 Connect. The server leaves the old J5 Connect only
once the new one accepts it. When the new one refuses, the server stays joined to the old one.

Switching gives the same warning as leaving. Once the switch holds, it has the same effects as
leaving.

## Managed policies

A company can set a managed policy on its machines. The policy covers the server on that machine
and the desktop app there. The policy either names the company's own J5 Connect or turns J5
Connect off.

When the policy names the company's J5 Connect:

- Settings offers only that J5 Connect;
- the desktop app signs in only through it.

When the policy turns J5 Connect off:

- Settings says your organization turned it off;
- no one new gets into the server;
- the desktop app signs in through no J5 Connect.

When a server starts under a policy that doesn't allow its J5 Connect, the server leaves that J5
Connect. Every device that signed in through it is signed out, including the Owners' devices.
Settings says why. Devices paired without a sign-in keep working.

The mobile app and browsers read no machine policy. They follow the policy of the server they
reach.

With no policy, you choose any J5 Connect. The public one is offered first.

## Getting back in

When sign-in can't help, the first owner gets in from the server's own machine, in any of these
ways:

- the desktop app on the server's own machine;
- the link the server prints when it starts;
- `j5 auth pairing create`, run on the server's own machine with no `--person`.

These devices have no sign-in, and are never suspended.

Any Owner can also pair one more of their own devices without signing in:

- `j5 pair` on the server's own machine
  ([details](people-and-sharing.md#pairing-a-device-from-the-terminal));
- a pairing link from **Settings → Sharing & access**, made on another of your own devices.

Both pair the device as you. While you're suspended, a device paired either way is refused. A
device paired with `j5 pair` has no sign-in, so leaving a J5 Connect doesn't end it. A device
paired from a link in Settings takes the sign-in of the device that made the link, if that device
has one.
