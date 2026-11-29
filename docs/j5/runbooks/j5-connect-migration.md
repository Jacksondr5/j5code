---
title: "Migrating servers to J5 Connect"
kind: runbook
---

# Migrating servers to J5 Connect

How an Owner moves an existing J5 server onto a J5 Connect, from one J5 Connect to another, or off one. Why a server needs one is defined in [J5 Connect](../product/features/j5-connect.md): sharing with another person needs a J5 Connect, and one person on their own server needs none. Running a J5 Connect and registering a server with it is in the [J5 Connect runbook](j5-connect.md).

Part of this works on today's build and part waits for later releases. [Available now](#available-now) is what you can do today, from the server's machine. Everything under [Needs the J5 Connect admin and sign-in release](#needs-the-j5-connect-admin-and-sign-in-release) needs the release that adds sign-in to web, desktop and mobile, the People page's sign-in controls and the Inbox's waiting requests. A step that needs something more says so with **Needs:**.

## Which case is yours

| Your server today                                         | What to do                                                                                                                                                              |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only you, on your own devices                             | [Nothing](#a-server-with-one-person)                                                                                                                                    |
| Other people came in by links                             | [Join now](#join-a-j5-connect-from-the-command-line), then [let everyone in](#a-shared-server-joins-a-j5-connect), before [links retire](#when-links-for-people-retire) |
| Joined to the public J5 Connect, moving to your company's | [Move to the other J5 Connect](#moving-to-another-j5-connect)                                                                                                           |
| Joined to one, and you want out                           | [Leave it](#leaving-a-j5-connect)                                                                                                                                       |

## Available now

### Keep a way back in

Every section below starts here. Joining, moving and leaving can sign out devices that signed in, so before each one, make sure you can reach the server as an Owner without a sign-in, and test it:

1. On the server's own machine, as its first owner, open the desktop app, or run `j5 auth pairing create` with no `--person` (add `--base-dir <home>` if the server's home isn't the default one) and open the link it prints on a second device. Another Owner runs `j5 pair --person` with their own name there instead.
2. On that device, open Settings and check that the server is listed as one you own.
3. Keep that device paired as it is: don't sign in on it.

A device paired this way isn't tied to a sign-in, so leaving or moving a J5 Connect doesn't end it. One the first owner paired on the server's machine, with the desktop app, the startup link or a bare `j5 auth pairing create` link, is never suspended either, so it gets you in even when every Owner is suspended. A device another Owner paired with `j5 pair --person` is refused while that Owner is suspended.

### A server with one person

Nothing changes. You pair your own devices as you do now. Phone notifications don't need a J5 Connect.

Join one only if you want what it adds for one person: a gateway address, for using the server away from its network, for hosted agents, or for webhooks. **Needs:** the gateway release.

A server where anyone other than you came in by a link is not single player, even if they rarely use it: follow the shared-server sections below.

### Join a J5 Connect from the command line

Today a server can join a J5 Connect from its own machine. A first join signs nobody out: people's link-paired devices keep working. Joining in place of another J5 Connect is a move, which does sign people out ([Moving to another J5 Connect](#moving-to-another-j5-connect)). Letting people in needs the admin and sign-in release, so until then someone who signs in waits, and their request runs out after seven days. Joining now gets the registration done early.

1. [Keep a way back in](#keep-a-way-back-in).
2. **Choose the J5 Connect.** Today that is your company's, or one you run. **Needs**, for the public one at `connect.j5.codes`: the public J5 Connect running. **Needs**, for a managed policy that names one J5 Connect or turns J5 Connect off: the release that adds the policy's J5 Connect key.
3. **Print the return addresses** on the server's machine, adding `--address` for each address people reach the server at that it can't find itself:

   ```bash
   j5 auth connect redirect-uris --base-dir <home> --address https://j5.example.com
   ```

4. **Register the server.** Send every line it printed to the J5 Connect's operator, who adds a client with one `--redirect-uri` per line and gives you a client id and secret ([Register a J5 server](j5-connect.md#register-a-j5-server)). Keep the secret in a file only you can read.
5. **Join**, repeating every `--address` from step 3:

   ```bash
   j5 auth connect join https://connect.example.com --base-dir <home> \
     --client-id billing-server --client-secret-file ./connect-client-secret \
     --address https://j5.example.com
   ```

   It checks the secret and every return address first, and changes nothing if one is missing. With the server running, the running server makes the change.

To undo it, run `j5 auth connect leave --base-dir <home>` ([Leaving a J5 Connect](#leaving-a-j5-connect)).

## Needs the J5 Connect admin and sign-in release

### A shared server joins a J5 Connect

People who came in by a link keep their name, their levels and their devices. Joining gives no one an account by itself: each person adds a sign-in to themselves from a device they already use. No Owner matches accounts to people. From then on they sign in on any device, and they keep their access when links for people retire.

1. [Keep a way back in](#keep-a-way-back-in).
2. **Check that everyone can sign in at the J5 Connect.** On a company J5 Connect, everyone needs a company account. Someone who has none, such as a contractor, can't sign in, and a server trusts one J5 Connect, so they can't use another beside it. Your company adds them to its identity provider; otherwise what happens to them when links retire depends on [that release](#when-links-for-people-retire).
3. **Join**, from the command line as [above](#join-a-j5-connect-from-the-command-line), or from Settings on web or desktop. **Needs**, to join by signing in at the J5 Connect: self-registration. When you join by signing in, that account is already yours; otherwise add your own sign-in as in step 4.
4. **Tell people.** Each of them opens the server at its own address on a device they already use and signs in there. That adds the account to them at once, with nothing for an Owner to do ([J5 Connect](../product/features/j5-connect.md) AC50). Sign-in isn't offered over an SSH route.
5. **Have each person sign in on every device they'll keep using.** A device that signed in carries their account; a device still paired only by link doesn't, and its fate when links retire is open (below).
6. **Check the People page.** Each person shows the account they sign in as, and anyone who hasn't signed in yet shows no sign-in. Follow up with those people.

If someone added the wrong account to themselves, remove that sign-in from their row, and they sign in again with the right one.

Once you've joined:

- **Offboarding suspends people.** A refresh that the J5 Connect answers with a verified ID token confirms an account. A server checks every account when it starts and every hour after. A check that the J5 Connect answered, or any unanswered check from the 24th in a row on, suspends the person of every account that has by then gone 24 hours unconfirmed; a server error or no reply from the J5 Connect's token endpoint counts as unanswered. A restart counts as a check, and time the server spends asleep or stopped doesn't. So no one is suspended sooner than 24 hours after their account was last confirmed, and on a running server a disabled account's person is suspended at the first answered check after that, or within about two days at worst while the J5 Connect doesn't answer. A suspended person has no access at all: every device of theirs is refused, and so are the MCP clients they approved, but their sessions and approvals stay. Owners are asked in their Inbox whether to remove them. The suspension lifts by itself when the J5 Connect confirms the account again, with no one signing in again, or when an Owner removes that person's sign-in. Devices the first owner paired on the server's own machine are never suspended: the machine is the root of trust, so it is always a way back in.
- **A suspension covers every device.** It refuses a person's link-paired devices too. To cut someone off for good, remove them, from the Inbox item or the People page.
- **Sharing makes invitations.** An Owner shares from the same places as before, and the person signs in to use the invitation. Links you made before joining keep working until they're used, expire or are revoked.
- **Agents are untouched.** Links between servers, `j5 a2a` machine senders and MCP clients use their own credentials and need nothing.

**Needs**, for each of these: suspension, the release that replaces ending sign-ins with it ([#1305](https://github.com/Jacksondr5/j5code/issues/1305)); guest links and the gateway, the gateway release; phone notifications through J5's push relay, the push release.

### When links for people retire

A later release retires links for people. After it, an Owner can't make a link for someone else, `j5 pair` makes a link only for an Owner's own device, and a link for a person that wasn't used before the upgrade stops working. Your own pairing on the server's machine, and an Owner's Connections link for their own device, stay.

Before you upgrade to that release:

1. [Keep a way back in](#keep-a-way-back-in).
2. Have everyone who still uses the server sign in on every device they need to keep using, and check the People page shows an account for each of them.
3. Revoke any link not used yet, and invite those people instead.
4. Find any script that pairs someone else's device with `j5 pair --person` or `j5 auth pairing create --person`, and invite those people instead.

Devices paired without anyone else's link are settled: one paired from the server's machine, or from an Owner's own Connections link, keeps working through the upgrade, a move to another J5 Connect, a rollback and leaving. Nothing that ends sign-ins ends it, so [your way back in](#keep-a-way-back-in) holds throughout; the first owner's devices from the server's machine hold even through a suspension.

What is not decided is a device another person paired from a link an Owner made for them, still paired only by that link. It is one of these, and once it's decided, People and access states it as a criterion and this section keeps only that one:

- **It keeps working until its person has an account,** and then falls under that account's offboarding. Until then, a move, a rollback or leaving doesn't touch it; once its person has an account, it ends whenever that account's sign-in does, a move, a rollback or leaving included.
- **It keeps working while it's used,** and ends after 30 days unused. A move, a rollback or leaving doesn't touch it.
- **It ends at the upgrade.** Nothing later touches it, since it's gone.

Whether leaving a J5 Connect ends such a device whatever the option is part of the same decision.

Whichever it is, a person whose device stops working gets back in by opening the server at its own address on that device and signing in, which needs an account at the J5 Connect's identity provider. Someone with none, such as a contractor without a company account, stays out once their link-paired device ends, under whichever option ends it: an Owner removes them, and they come back once they have an account, by an invitation or the waiting room. An Owner who has lost every device gets back in [from the server's machine](#keep-a-way-back-in).

### Moving to another J5 Connect

For example, from the public J5 Connect to your company's. A server trusts one J5 Connect, and a different J5 Connect is a different issuer, so the server can't carry accounts across. Joining the new one clears every account from the old: devices that signed in through it, and devices paired from those, are signed out, each told why; waiting requests are dropped; unused invitations end; guest links are revoked. Everyone keeps their name and levels, and adds a sign-in from the new one to themselves. Until moving people between J5 Connects exists ([#1307](https://github.com/Jacksondr5/j5code/issues/1307)), that needs a device each person still has that wasn't signed out. Devices paired without a sign-in are untouched: your own always, and another person's link-paired device until links for people retire, after which [the open decision](#when-links-for-people-retire) says what a move or a rollback does to it.

1. [Keep a way back in](#keep-a-way-back-in). Your own devices that signed in are signed out too.
2. **Register the server at the new J5 Connect** by hand, as in [Join a J5 Connect from the command line](#join-a-j5-connect-from-the-command-line), steps 3 and 4. Leave the old J5 Connect's client registered until the new one works.
3. **Tell people** when it happens, and that they sign in again with their new account.
4. **Join the new J5 Connect** with step 5 of the same section. Joining it leaves the old one; there is no step to leave first.
5. **Everyone adds their new sign-in.** Each person signs in with their new account from a device they still have that was paired without a sign-in, which adds the account to them, as in the previous section's step 4. Someone whose only devices signed in through the old J5 Connect has none left: remove them and invite them again.
6. **Check the People page**: everyone shows their new account.
7. **Redo what used the old J5 Connect's address.** If the server's gateway was on, its address changes: give hosted agents and webhooks the new one, and turn the gateway on again if the new J5 Connect offers one. Share threads with guests again. Phone notifications are unaffected. **Needs:** the gateway release.
8. **Ask the old J5 Connect's operator to remove the server's client.**

To roll back before step 8, join the old J5 Connect again with its client id and secret. That clears the new accounts the same way, and everyone adds their old account again as in step 5.

Changing the identity provider behind the same J5 Connect keeps its issuer but gives everyone a new account; follow the order in [Choose an identity provider](j5-connect.md#choose-an-identity-provider). Registering the server with a new client id at the same J5 Connect also clears every account, as a move does; rotating the secret doesn't.

### Leaving a J5 Connect

Leaving works today: `j5 auth connect leave --base-dir <home>` on the server's machine, or, with the admin and sign-in release, Leave in Settings. [Keep a way back in](#keep-a-way-back-in) first.

Leaving from Settings first warns you, naming who will be signed out. It then signs out every other device that signed in through the J5 Connect and every device paired from one of those, each told why. The device you left from stays connected as yours, with no sign-in. `j5 auth connect leave` on the machine has no such device, so it signs out every device that signed in. Leaving also drops waiting requests, ends unused invitations, revokes guest links, ends the gateway address, and lifts every suspension, since it clears every account. People keep their names and levels. A server that has left keeps its people and lets no one new in.

Devices paired without a sign-in:

- **Your own, paired from the server's machine or from your own Connections link,** keep working. Leaving doesn't touch your way back in.
- **Other people's, paired from a link an Owner made for them,** keep working before links for people retire, and an Owner can send each person a link to get back in. After, what happens to them is the open decision [above](#when-links-for-people-retire). People get back in once the server joins a J5 Connect again: the same one, by joining again, or another.

When someone's access must end, remove them from the People page, or end a single device there or in upstream's Connections settings. Then ask the J5 Connect's operator to remove the server's client.
