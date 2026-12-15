---
title: "J5 Connect — running one, and registering J5 servers with it"
kind: runbook
---

# J5 Connect

A J5 Connect signs people in to J5 servers through an identity provider you choose: your company's (Entra ID, Okta or another OpenID Connect provider), GitHub, or Google. It is one container, running Dex behind Caddy, plus Postgres for Dex's state. J5 servers run separately, and each one trusts the J5 Connect it joins. What it does for the people on a server is defined in [J5 Connect](../product/features/j5-connect.md) and [People and access](../product/features/people-and-access.md); this page tells an operator what to run.

Today the image holds sign-in. The gateway joins it in a later release, and this page gains its steps then. Push doesn't run on a J5 Connect: it goes through J5's own push relay. For moving existing servers onto a J5 Connect, see [Migrating servers to J5 Connect](j5-connect-migration.md).

## Deploy a J5 Connect

You need Docker with Compose 2.24.4 or later, and a DNS name pointing at the host. Caddy listens on ports 80 and 443 and gets a certificate for that name from a public authority, so both ports must be reachable from the internet; for a host that isn't, see [An internal deployment](#an-internal-deployment). The Compose file and the image's sources live in `infra/j5-connect/` of the J5 Code repository. Compose builds the image there, and every base image it uses is pinned by digest.

In `infra/j5-connect/`, create your settings file with only you able to read it:

```bash
install -m 600 .env.example .env
```

Choose the identity provider first ([Choose an identity provider](#choose-an-identity-provider)) and register J5 Connect with it: the stack won't start until the provider's client ID and secret are set. To check DNS and TLS before you have them, set placeholder values, and replace them before anyone signs in.

Then fill in these values:

- `J5_CONNECT_ISSUER` is the public HTTPS origin, such as `https://connect.example.com`, with no path and no trailing slash. It can't carry a port unless you remap Caddy's: Caddy listens on 443 inside the container.
- `POSTGRES_PASSWORD` is a password you generate for the stack's Postgres.
- `J5_CONNECT_PROVIDER` is `oidc`, `github` or `google`.
- `J5_CONNECT_UPSTREAM_CLIENT_ID` and `J5_CONNECT_UPSTREAM_CLIENT_SECRET` are J5 Connect's own credentials at that provider. Register the issuer followed by `/callback` as that application's redirect URI.
- For `oidc` only, `J5_CONNECT_UPSTREAM_ISSUER` is the provider's issuer, exactly as its discovery document gives it, and must be HTTPS. `J5_CONNECT_OIDC_SCOPES` defaults to `profile email offline_access`; J5 Connect adds `openid`. `J5_CONNECT_OIDC_GET_USER_INFO` is `true` (the default) or `false`; leave it `true` so J5 Connect reads the person's details from the provider's UserInfo endpoint when a refresh brings no ID token.

Start it. It starts with no J5 servers registered; each one registers itself when its Owner joins, under the rule you choose in [Self-registration](#self-registration):

```bash
docker compose up -d --build
```

Keep the two named volumes across upgrades, and keep your `.env` and Caddy's data where you can recover them. Losing Postgres signs everyone out of every server that trusts this J5 Connect, and each server's Owner has to join again.

### Back up Postgres

Postgres holds everyone's sign-in state, the registered clients, and, in its `keys` table, Dex's signing keys: anyone with a dump can sign tokens as this J5 Connect. The backup job in `infra/j5-connect/backup/` runs every night on the J5 Connect's host. It pipes `pg_dump` through `age` to a public key whose private key never comes near the host, so no unencrypted dump touches the disk. Then it saves the result off the host: to AWS S3, to S3-compatible storage, or to a folder such as a mounted backup share.

A run fails, and saves nothing, when `pg_dump` or `age` fails or the encrypted dump is under 1 KiB. A failed run writes an error line to the journal and, with a heartbeat URL, pings its `/fail`. A good run logs where the file went, with the object's ETag and VersionId for S3. Its temporary files are removed even when it's killed.

The job covers Postgres only. The allow-list lives in the `caddy-data` volume, so keep its entries (`allow list`) where you can add them again.

#### Where the backup goes

Choose one, and set it in `backup.env`:

- **AWS S3:** a bucket at a different provider from the host, with versioning on, public access blocked, and a lifecycle rule that expires current and old versions after your retention period, such as 30 days. Set `J5_BACKUP_BUCKET` and `J5_BACKUP_REGION`. The host's credential, in `aws.env`, can only write: `s3:PutObject` on the bucket's objects, and nothing else. Restoring uses a different credential, which can read.
- **S3-compatible storage,** such as Ceph, SeaweedFS, Cloudflare R2 or Backblaze B2: set it up as for AWS S3, as far as the store allows, and also set `J5_BACKUP_S3_ENDPOINT` to the store's endpoint and `J5_BACKUP_REGION` to the region it documents. The job addresses the bucket by path, as `<endpoint>/<bucket>/…`. It uploads from a container on Docker's default network, so the endpoint must be reachable from there: an address of the host rather than `127.0.0.1` for a store on the same machine. If the endpoint's certificate comes from your own authority, set `J5_BACKUP_S3_CA_FILE` to that authority's certificate. Over HTTPS, the dump's SHA-256 checksum travels as a trailer on a chunked upload, which some stores reject. If uploads fail with a checksum, trailer or "not implemented" error, set `J5_BACKUP_S3_CHECKSUM=off`: the upload is then a plain one, signed with its SHA-256, which the store still checks. A store without versioning gives no VersionId, and the job says so.
- **A folder,** such as one on a backup share mounted on the host: set `J5_BACKUP_DIR` to a folder on the share, not to the mount point itself. The job never creates it, so a share that isn't mounted fails the run instead of filling the host's disk. Each run adds one encrypted file, about as big as the database, and deletes nothing. How long files are kept is the share's job, through its snapshots or a cleanup of its own, just as a lifecycle rule is the bucket's.

#### Prepare the key

- **An age key pair, made away from the host,** with `age-keygen -o backup-key.txt`. It prints the public key, which goes on the host. Keep the private key in your password manager, and then delete the file.
- **Optionally, a heartbeat check,** such as Healthchecks.io, scheduled like the timer (daily at 06:15 UTC) with an hour's grace. It alerts when a run fails or doesn't happen.

#### Install the job

On the host, from `infra/j5-connect/`:

```bash
sudo apt install age curl
sudo install -m 755 backup/j5-connect-backup /usr/local/sbin/
sudo install -m 644 backup/j5-connect-backup.service backup/j5-connect-backup-failed.service \
  backup/j5-connect-backup.timer /etc/systemd/system/
sudo install -d -m 700 /etc/j5-connect/backup
sudo install -m 600 backup/backup.env.example /etc/j5-connect/backup/backup.env
sudo install -m 600 /dev/null /etc/j5-connect/backup/aws.env
sudo install -m 600 /dev/null /etc/j5-connect/backup/healthcheck-url
```

Then fill in the files in `/etc/j5-connect/backup/` with `sudoedit`, so no secret passes through your shell:

- `backup.env`: the `infra/j5-connect` directory and where the backup goes. Its comments list the other settings.
- `age-recipient.txt`: the age public key.
- `aws.env`, for S3 only: `AWS_ACCESS_KEY_ID=` and `AWS_SECRET_ACCESS_KEY=` lines for the write-only credential, without quotes.
- `healthcheck-url`: the heartbeat's ping URL, on one line. Leave it empty to run without one.

Then start the timer:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now j5-connect-backup.timer
```

It runs the job daily at 06:15 UTC, plus up to 10 minutes, and catches up on a missed run when the host comes back. To change the time, use `sudo systemctl edit j5-connect-backup.timer`, and move the heartbeat's schedule with it. When you pull a new revision of the repository, install the script and units again the same way. The script pins the AWS CLI image it uploads with.

#### Run it by hand

Run it once after installing it, and before every upgrade:

```bash
sudo systemctl start j5-connect-backup.service
sudo journalctl -u j5-connect-backup.service -n 20
```

`start` returns when the run ends. A good run's last line is `Uploaded s3://… (N bytes), ETag …, VersionId ….`, or `Wrote <folder>/… (N bytes).` A failed one starts with `FAILED:` and says what failed. To list failures, run `sudo journalctl -p err -t j5-connect-backup-failed`.

#### Run a failure drill

The drill points the job at a database that doesn't exist. Its settings sit under `/run`, so they're gone at the next reboot, and systemd reads them after `backup.env`, so they win:

```bash
printf 'J5_BACKUP_DB=j5_drill_no_such_db\nJ5_BACKUP_HEARTBEAT_URL_FILE=/dev/null\n' |
  sudo tee /run/j5-connect-backup-drill.env
sudo mkdir -p /run/systemd/system/j5-connect-backup.service.d
printf '[Service]\nEnvironmentFile=/run/j5-connect-backup-drill.env\n' |
  sudo tee /run/systemd/system/j5-connect-backup.service.d/zz-failure-drill.conf
sudo systemctl daemon-reload
sudo systemctl start j5-connect-backup.service
sudo journalctl -u j5-connect-backup.service -n 5
sudo journalctl -p err -t j5-connect-backup-failed -n 1
sudo rm /run/systemd/system/j5-connect-backup.service.d/zz-failure-drill.conf /run/j5-connect-backup-drill.env
sudo systemctl daemon-reload
sudo systemctl reset-failed j5-connect-backup.service
```

`start` fails, the job's journal says `FAILED: pg_dump exited 1. Nothing was saved.`, and the failure unit logs its error line. The empty heartbeat URL keeps the drill from paging anyone. Leave that line out to test the alert too; the next good run clears it. Run the drill well away from the timer's time, since a nightly run that starts while the drop-in is in place fails too, and [run the job by hand](#run-it-by-hand) afterwards to see a good run.

#### Restore

Restore into an empty `connect` database, before J5 Connect starts, on a new host or after replacing the Postgres volume. The private key stays on your own machine: you decrypt there and send the dump to the host over SSH.

1. On your machine, with a credential that can list and read the bucket's versions (`s3:ListBucketVersions` and `s3:GetObjectVersion`), find the dump and its version with `aws s3api list-object-versions --bucket <bucket> --prefix postgres/`. Then download that version with `aws s3api get-object --bucket <bucket> --key <key> --version-id <version> backup.dump.age`. For a store without versioning, list instead with `aws s3api list-objects-v2 --bucket <bucket> --prefix postgres/` (`s3:ListBucket` and `s3:GetObject`), and leave out `--version-id`. With `J5_BACKUP_S3_ENDPOINT` set, pass the same endpoint to both commands as `--endpoint-url`. With a folder, copy the `j5-connect-<time>-….dump.age` file you want from it instead, and call it `backup.dump.age`.
2. On your machine, save the private key in a file only you can read, then decrypt the dump straight into a file on the host that only your SSH user can read:

   ```bash
   set -o pipefail
   umask 077
   # save the private key as ~/backup-key.txt
   age -d -i ~/backup-key.txt backup.dump.age | ssh <host> 'umask 077 && cat > restore.pgc'
   ```

   Then delete `~/backup-key.txt`. If the command fails, run it again.

3. On the host, in `infra/j5-connect/`, start Postgres alone, load the dump in one transaction, and only if that worked, delete the dump and start the rest. Run Compose as you do for the stack, with `sudo` if `.env` is root's:

   ```bash
   docker compose up -d --wait postgres &&
     docker compose exec -T postgres pg_restore -U connect -d connect --no-owner \
       --single-transaction --exit-on-error < ~/restore.pgc &&
     rm ~/restore.pgc &&
     docker compose up -d
   ```

   `~/restore.pgc` holds the same signing keys as the database, so delete it too if you give up on a restore.

4. Check that `clients list` shows the servers you expect, and that someone can sign in.

Rehearse a restore once, into a throwaway container from the same Postgres image, before you need one.

### The Dex settings the image enforces

J5 Connect refuses to start without the Dex settings that let J5 servers notice a disabled account, so keep them as the image sets them:

- Dex's own sessions are off. With them on, Dex keeps answering refreshes for a user who was deleted upstream.
- Only the authorization-code and refresh-token grants are allowed.
- Dex gives out a new refresh token on a refresh more than 30 seconds after it last gave one out. A refresh within those 30 seconds gets the current refresh token back. Those 30 seconds are Dex's reuse interval.
- The image accepts a reuse interval of whole seconds from `1s` to `60s`, written like `30s`. The image refuses to start with rotation turned off.
- Within the reuse interval, Dex answers the refresh token it last replaced by sending the current refresh token. So a server whose reply from Dex was lost gets its token back when it retries. Without the interval, that server would keep a dead token, and the person on that account would be suspended 24 hours later.
- Within the reuse interval, Dex doesn't ask the identity provider. A server checks each account every hour, so only the server's immediate retry falls inside the interval.
- With `oidc`, the scopes must include `offline_access`, so the provider issues refresh tokens. Without it, every refresh fails, and everyone is suspended once their account has gone 24 hours unconfirmed.
- Dex's management API listens only inside the container, with reflection off.

### Choose an identity provider

A J5 Connect takes exactly one sign-in provider: one generic OpenID Connect provider, GitHub, or Google. It can't offer GitHub and Google together, or any two at once.

- **Entra ID, Okta and other OpenID Connect providers:** choose `oidc`, and let your application request `offline_access` and receive refresh tokens. Entra's ID token has no `email_verified`, so for Entra set `J5_CONNECT_OIDC_SCOPES` to `profile offline_access`. Sign-ins then reach J5 without an email, and Owners see a name or username when they let someone in.
- **Google or Google Workspace:** choose `google`. For a Workspace-only J5 Connect, set the OAuth application's audience to your organization.
- **GitHub:** choose `github`, and register a GitHub OAuth app.

J5 servers know each account by J5 Connect's issuer and the id J5 Connect gives the person, never by email. J5 Connect makes that id from the provider and the person's id there, so changing the upstream issuer or the provider gives everyone a new id, while their old sign-in still holds their person. Change it in this order, on each server that trusts this J5 Connect:

1. Make sure each server's first owner has a device paired on the server's own machine, with the desktop app, the startup link or a bare `j5 auth pairing create` link. Those devices are never suspended, so they get an Owner in whatever happens to sign-ins ([Migrating servers to J5 Connect](j5-connect-migration.md#keep-a-way-back-in)).
2. Change the provider settings in `.env` and run `docker compose up -d`.
3. Within a day, for each person, an Owner removes their old sign-in from their row on the People page. That signs out the devices that signed in with it, and lifts a suspension if the old account has gone unconfirmed that long.
4. The person then signs in with their new account from a device they still have that was paired without a sign-in, which adds the account to them ([J5 Connect](../product/features/j5-connect.md) AC50). A server refuses a second account for someone who still has one, which is why step 3 comes first. Someone with no such device is removed and invited again, until moving people between J5 Connects exists ([#1307](https://github.com/Jacksondr5/j5code/issues/1307)).

Changing `J5_CONNECT_ISSUER` itself is a new J5 Connect to every server; see [Moving to another J5 Connect](j5-connect-migration.md#moving-to-another-j5-connect).

GitHub and Google accounts outlive a job, and they can't tell J5 that someone left. With those, an Owner removes the person on each server.

### An internal deployment

On a host the internet can't reach, give Caddy your own certificate. Copy the bundled `infra/j5-connect/Caddyfile` and add a `tls` line inside its site block, keeping its `reverse_proxy` line, which is what sends sign-ins on to Dex:

```caddyfile
{
	admin off
	skip_install_trust
}

{$J5_CONNECT_HOST} {
	tls /certs/cert.pem /certs/key.pem
	redir / https://j5.codes 302
	reverse_proxy /j5/registrations* 127.0.0.1:5559
	reverse_proxy 127.0.0.1:5556
}
```

Use `tls internal` instead for Caddy's own authority. Keep both `reverse_proxy` lines: the first is self-registration's. The file can use only `{$J5_CONNECT_HOST}` and its own certificate paths; Caddy is given no other settings. Mount it over `/opt/j5-connect/Caddyfile` with a read-only volume in your Compose file, and mount your certificate files the same way.

Every J5 server that joins must trust that authority: start the server with `NODE_EXTRA_CA_CERTS` set to its certificate. So must a `j5 auth connect` command run while no server is running on that home, since it checks the J5 Connect itself, and every browser and phone people sign in from.

## Register a J5 server

A J5 server trusts one J5 Connect, and the J5 Connect needs a client for each server.

### Self-registration

A server's Owner joins by signing in at the J5 Connect, from Settings → People on the server, or with `j5 auth connect join https://connect.example.com` on the server's own machine, which prints an address to open in a browser there. The server registers itself with every address people reach it at, and the Owner's account becomes their sign-in. You register nothing by hand.

Choose who may add servers with `J5_CONNECT_REGISTER` in `.env`, then run `docker compose up -d`:

- `allow-list`, the default: only accounts whose verified email is on the allow-list. It starts empty, so no one can add a server until you add them.
- `everyone`: every account your identity provider signs in. Use it on a company J5 Connect whose provider signs in only employees.
- `group:<name>`: only accounts whose `groups` claim includes that group, such as an admin group. It needs `J5_CONNECT_PROVIDER=oidc` and a provider that sends groups in its ID token; for providers that send them only when asked, add `groups` to `J5_CONNECT_OIDC_SCOPES`.

Manage the allow-list while J5 Connect keeps running, from `infra/j5-connect/`. A change applies to the next sign-in:

```bash
docker compose exec connect j5-connect allow add owner@example.com
docker compose exec connect j5-connect allow remove owner@example.com
docker compose exec connect j5-connect allow list
```

The list lives in the `caddy-data` volume, so keep that volume across upgrades. Removing an account stops it adding servers; the servers it already added keep their clients.

Whoever signs in to approve a join becomes the joining Owner's sign-in on that server. So if an allowed admin approves a join for an Owner who isn't on the list, the Owner removes that sign-in from their row on the People page afterwards and adds their own.

An account the rule refuses is told so on its server, which stays as it was. Each server it adds gets a client named after the server, with an id starting `j5-`, which `clients list` shows. The registrar's own client, `j5-connect-registrar`, lives only in the image's configuration and isn't listed.

### By hand

Registering by hand is an operator's tool, for recovering a server whose registration broke. Self-registration is the way the product joins a server. For a first install:

1. On the J5 server, as an Owner, print the redirect URIs it needs:

   ```bash
   j5 auth connect redirect-uris
   ```

   There's one per address the server is reached at, each ending in `/api/j5/identity/callback`: always its loopback address, then the LAN and tailnet addresses it advertises. Add `--address <url>` for an address the server can't find itself, such as an HTTPS name in front of it; repeat it for several. On a server with more than one home, add `--base-dir <home>` to every `j5 auth connect` command, to reach the server running on that home. For example, with `--address https://j5.example.com` on the default port:

   ```text
   http://localhost:3773/api/j5/identity/callback
   http://192.168.1.20:3773/api/j5/identity/callback
   https://j5.example.com/api/j5/identity/callback
   ```

2. On J5 Connect, in `infra/j5-connect/`, add a client for the server with a client id of your choosing and one `--redirect-uri` for every line step 1 printed. J5 Connect keeps running:

   ```bash
   docker compose exec connect j5-connect clients add --id billing-server --name "Billing server" \
     --redirect-uri http://localhost:3773/api/j5/identity/callback \
     --redirect-uri http://192.168.1.20:3773/api/j5/identity/callback \
     --redirect-uri https://j5.example.com/api/j5/identity/callback
   ```

   It prints the client's secret once. Give it to the server's Owner, who keeps it in a file only they can read on the server. To use a secret you already have instead, pass it from a file on the host:

   ```bash
   docker compose exec -T connect j5-connect clients add --id billing-server --name "Billing server" \
     --redirect-uri http://localhost:3773/api/j5/identity/callback \
     --redirect-uri http://192.168.1.20:3773/api/j5/identity/callback \
     --redirect-uri https://j5.example.com/api/j5/identity/callback \
     --secret-file - < ./secret-file
   ```

3. On the J5 server, join, repeating every `--address` you gave in step 1:

   ```bash
   j5 auth connect join https://connect.example.com \
     --client-id billing-server --client-secret-file ./connect-client-secret \
     --address https://j5.example.com
   ```

   Joining works out the redirect URIs again from those addresses and saves them, so an address left off here is one people can't sign in at. Pass `-` as the file to read the secret from stdin. Joining checks the secret and every redirect URI first. If one is missing, it prints the full list and changes nothing.

To stop trusting a J5 Connect, run `j5 auth connect leave` on the server. It prints who will be signed out, and leaves only when you run it again with `--yes`. Leaving signs out every device that signed in through it; see [Leaving a J5 Connect](j5-connect-migration.md#leaving-a-j5-connect).

### Manage clients

Each command runs on J5 Connect, in `infra/j5-connect/`, while it keeps running, and starts with `docker compose exec connect j5-connect clients`:

- `list` prints every client's id and redirect URIs, as JSON.
- `update --id ID --redirect-uri URI [--redirect-uri URI …]` replaces a client's redirect URIs with the ones given, so pass every one the server needs. When a server gains an address, run `redirect-uris` on it with every `--address`, old and new, update its client with the full list, and join again with every `--address`.
- `rotate --id ID [--secret-file PATH]` gives a client a new secret, which must differ from the current one, and keeps its id, name and redirect URIs. Rotate rather than remove and add: a server that joins again at the same issuer with the same client id keeps everyone's sign-in, but a new client id, even at the same issuer, clears every account on that server, and everyone signs in and is let in again. It prints the new secret once when no file is given. Sign-in can fail for a moment while it runs. If it fails partway, run `list`: `add` the client again if it's missing, or run `rotate` again if it's there. The server's Owner then joins again with the new secret, and its signed-in people stay signed in. Until they do, the server can't confirm anyone, and each person is suspended once their account has gone 24 hours unconfirmed ([How long access lasts](#how-long-access-lasts)).
- `remove --id ID` deletes a client, and its server can no longer sign anyone in.

A `--secret-file` path is inside the container. To read a file on the host, pass `--secret-file -` and run the command as `docker compose exec -T connect … < ./secret-file`.

## The public J5 Connect

J5 runs the public J5 Connect at `connect.j5.codes`. It is this same image and Compose file on one VPS, never a machine that runs a J5 server, and its Postgres is backed up as [above](#back-up-postgres). The gateway comes later, on its own domain ([#1281](https://github.com/Jacksondr5/j5code/issues/1281)).

Sign-up is limited to an allow-list for now ([#1267](https://github.com/Jacksondr5/j5code/issues/1267)), because a public gateway open to anyone is a free tunnel for strangers. It runs with `J5_CONNECT_REGISTER=allow-list`, so only an account on the allow-list can add a server; add and remove accounts with the `j5-connect allow` commands under [Self-registration](#self-registration).

## How long access lasts

A refresh that the J5 Connect answers with a verified ID token confirms an account. A server checks every account when it starts and every hour after. A check that the J5 Connect answered, or any unanswered check from the 24th in a row on, suspends the person of every account that has by then gone 24 hours unconfirmed; a server error or no reply from the J5 Connect's token endpoint counts as unanswered. A restart counts as a check, and time the server spends asleep or stopped doesn't. So no one is suspended sooner than 24 hours after their account was last confirmed, and on a running server a disabled account's person is suspended at the first answered check after that, or within about two days at worst while the J5 Connect doesn't answer. A suspended person has no access at all: every device of theirs is refused, and so are the MCP clients they approved, but their sessions and approvals stay. Owners are asked in their Inbox whether to remove them. The suspension lifts by itself when the J5 Connect confirms the account again, with no one signing in again, or when an Owner removes that person's sign-in. Devices the first owner paired on the server's own machine are never suspended: the machine is the root of trust, so it is always a way back in.

Dex answers an outage at your identity provider with a server error, so an outage counts as unanswered. People suspended by a long outage get their access back at the first check after it's over, without signing in again. Removing someone from a server cuts them off at once, whatever their sign-in.

## Upgrade the pinned Dex

The image pins Dex, and the files taken from Dex's release, so an upgrade is a change to the repository, tested before it is deployed:

1. In `infra/j5-connect/Dockerfile`, change Dex's image tag and digest, the version in the URL of Dex's `api.proto`, and that file's checksum. In `compose.test.yaml`, change the test identity provider's Dex image to the same tag and digest.
2. Read Dex's release notes for changes to sessions, refresh tokens, connectors, Postgres storage or the gRPC client API that `j5-connect clients` uses.
3. Run the image's tests, as CI does, from `infra/j5-connect/`:

   ```bash
   python3 test/check_config.py
   COMPOSE_FILE=compose.yaml:compose.test.yaml COMPOSE_PROFILES=test COMPOSE_PROJECT_NAME=j5-connect-test \
     docker compose up --build --wait --wait-timeout 60
   COMPOSE_FILE=compose.yaml:compose.test.yaml COMPOSE_PROFILES=test COMPOSE_PROJECT_NAME=j5-connect-test \
     python3 test/offboarding.py docker compose
   COMPOSE_FILE=compose.yaml:compose.test.yaml COMPOSE_PROFILES=test COMPOSE_PROJECT_NAME=j5-connect-test \
     docker compose down --volumes
   ```

   The offboarding test proves that a user deleted upstream can no longer refresh, which is what offboarding rests on. Don't deploy a version it fails on.

4. Merge the change. On each J5 Connect, run the backup by hand ([Run it by hand](#run-it-by-hand)), pull the new revision, and run `docker compose up -d --build`. Dex migrates its own tables when it starts; keep the backup until people have signed in and refreshed on the new version.
