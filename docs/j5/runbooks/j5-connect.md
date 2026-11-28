---
title: "J5 Connect — running one and joining J5 servers to it"
kind: runbook
---

# J5 Connect

J5 Connect signs people in to your J5 servers through an identity provider you choose: your
company's (Entra ID, Okta or another OIDC provider), GitHub, or Google. It's one container,
running Dex and Caddy, plus Postgres for Dex's state. The J5 servers run separately, and each one
trusts the J5 Connect it joins. The behavior is defined in
[People and access](../product/features/people-and-access.md) (Sign-in and offboarding), and
[People and sharing](../user/people-and-sharing.md#signing-in-through-j5-connect) says what signing
in does for the people on a server. This page tells an operator what to run.

## Run your own J5 Connect

You need Docker with Compose 2.24.4 or later, and a DNS name pointing at the host. Caddy listens
on ports 80 and 443 and gets a certificate for that name from a public authority, so both ports
must be reachable from the internet; for a host that isn't, see
[An internal deployment](#an-internal-deployment). The Compose file and its images live in
`infra/j5-connect/` of the J5 Code repository, and each image is pinned by digest.

In `infra/j5-connect/`, create your settings file with only you able to read it:

```bash
install -m 600 .env.example .env
```

Then fill in these values:

- `J5_CONNECT_ISSUER` is the public HTTPS origin, such as `https://connect.example.com`, with no
  path and no trailing slash. It can't carry a port unless you remap Caddy's: Caddy listens on 443
  inside the container.
- `POSTGRES_PASSWORD` is a password you generate for the stack's Postgres.
- `J5_CONNECT_PROVIDER` is `oidc`, `github` or `google`.
- `J5_CONNECT_UPSTREAM_CLIENT_ID` and `J5_CONNECT_UPSTREAM_CLIENT_SECRET` are J5 Connect's own
  credentials at that provider. Register the issuer followed by `/callback` as that application's
  redirect URI.
- For `oidc` only, `J5_CONNECT_UPSTREAM_ISSUER` is the provider's issuer, exactly as its discovery
  document gives it, and must be HTTPS. `J5_CONNECT_OIDC_SCOPES` defaults to
  `profile email offline_access`; J5 Connect adds `openid`. `J5_CONNECT_OIDC_GET_USER_INFO` is
  `true` (the default) or `false`; leave it `true` so J5 Connect reads the person's details from
  the provider's UserInfo endpoint when a refresh brings no ID token.
- `J5_CONNECT_CLIENTS` is optional: J5 servers to create as clients when J5 Connect starts, as a
  JSON array. Each entry has exactly `id`, `name`, `secret` and `redirectURIs`. Put the value in
  single quotes, so that a `$` in a secret stays as it is. It only creates clients that are
  missing; manage them afterwards with the [client commands](#manage-clients).

Start it:

```bash
docker compose up -d --build
```

Keep the two named volumes across upgrades. Back up Postgres, which holds the signing keys and
everyone's sign-in state, and keep your `.env` and Caddy's data where you can recover them.

J5 Connect only starts with the Dex settings that let J5 servers notice a disabled account, so
keep them as the image sets them:

- Dex's own sessions are off.
- Only the authorization-code and refresh-token grants are allowed.
- Refresh tokens rotate on every use, with a reuse interval of zero.
- With `oidc`, the scopes must include `offline_access`, so the provider issues refresh tokens.

### Choose an identity provider

- **Entra ID, Okta and other OIDC providers:** choose `oidc`, and let your application request
  `offline_access` and receive refresh tokens. Entra's ID token has no `email_verified`, so for
  Entra set `J5_CONNECT_OIDC_SCOPES` to `profile offline_access`. Sign-ins then reach J5 without an
  email, and Owners see a name or username when they let someone in.
- **Google or Google Workspace:** choose `google`. For a Workspace-only J5 Connect, set the OAuth
  application's audience to your organization.
- **GitHub:** choose `github`, and register a GitHub OAuth app.

J5 servers know each account by J5 Connect's issuer and the id J5 Connect gives the person, never
by email. J5 Connect makes that id from the provider and the person's id there, so changing the
upstream OIDC issuer, or the provider, gives everyone a new id: each person signs in as a new
account, and an Owner binds it to them again.

GitHub and Google accounts outlive a job, and they can't tell J5 that someone left. With those,
an Owner removes the person on each server.

### An internal deployment

On a host the internet can't reach, give Caddy your own certificate. Copy the bundled
`infra/j5-connect/Caddyfile` and add a `tls` line inside its site block, keeping its
`reverse_proxy` line, which is what sends sign-ins on to Dex:

```caddyfile
{
	admin off
	skip_install_trust
}

{$J5_CONNECT_HOST} {
	tls /certs/cert.pem /certs/key.pem
	reverse_proxy 127.0.0.1:5556
}
```

Use `tls internal` instead for Caddy's own authority. The file can use only `{$J5_CONNECT_HOST}`
and its own certificate paths; Caddy is given no other settings. Mount it over
`/opt/j5-connect/Caddyfile` with a read-only volume in your Compose file, and mount your
certificate files the same way.

Every J5 server that joins must trust that authority: start the server with `NODE_EXTRA_CA_CERTS`
set to its certificate. So must every browser and phone people sign in from.

## Join a J5 server

A J5 server trusts one J5 Connect, and you register each server with it by hand. For a first
install:

1. On the J5 server, as an Owner, print the redirect URIs it needs:

   ```bash
   j5 auth connect redirect-uris
   ```

   There's one per address the server is reached at, each ending in
   `/api/j5/identity/callback`. Add `--address <url>` for an address the server can't find
   itself, such as an HTTPS name in front of it; repeat it for several.

2. On J5 Connect, in `infra/j5-connect/`, add a client for the server with a client id of your
   choosing and every redirect URI from step 1. J5 Connect keeps running:

   ```bash
   docker compose exec connect j5-connect clients add --id j5-server --name "J5 server" \
     --redirect-uri https://j5.example.com/api/j5/identity/callback
   ```

   It prints the client's secret once. Give it to the server's Owner, who keeps it in a file only
   they can read on the server. To use a secret you already have instead, pass it from a file on
   the host:

   ```bash
   docker compose exec -T connect j5-connect clients add --id j5-server --name "J5 server" \
     --redirect-uri https://j5.example.com/api/j5/identity/callback --secret-file - < ./secret-file
   ```

3. On the J5 server, join, repeating every `--address` you gave in step 1:

   ```bash
   j5 auth connect join https://connect.example.com \
     --client-id j5-server --client-secret-file ./connect-client-secret \
     --address https://j5.example.com
   ```

   Joining works out the redirect URIs again from those addresses and saves them, so an address
   left off here is one people can't sign in at. Pass `-` as the file to read the secret from
   stdin. Joining checks the secret and every redirect URI first. If one is missing, it prints the
   full list and changes nothing.

An Owner can also join from **Settings → People → Sign-in**
([People and sharing](../user/people-and-sharing.md#signing-in-through-j5-connect)). To stop
trusting a J5 Connect, run `j5 auth connect leave`, or choose **Leave** under **Sign-in**.

### Manage clients

Each command runs on J5 Connect, in `infra/j5-connect/`, while it keeps running, and starts with
`docker compose exec connect j5-connect clients`:

- `list` prints every client's id and redirect URIs, as JSON.
- `update --id ID --redirect-uri URI [--redirect-uri URI …]` replaces a client's redirect URIs
  with the ones given, so pass every one the server needs. When a server gains an address, run
  `redirect-uris` on it with every `--address`, old and new, update its client with the full list,
  and join again with every `--address`.
- `rotate --id ID [--secret-file PATH]` gives a client a new secret and keeps its id, name and
  redirect URIs. It prints the new secret once when no file is given. Sign-in can fail for a moment
  while it runs. The server's Owner then joins again with the new secret, and its signed-in
  people stay signed in. Until they do, the server can't confirm anyone, and after a day it signs
  them all out.
- `remove --id ID` deletes a client, and its server can no longer sign anyone in. If
  `J5_CONNECT_CLIENTS` lists it, take it out first, or the next start creates it again.

A `--secret-file` path is inside the container. To read a file on the host, pass `--secret-file -`
and run the command as `docker compose exec -T connect … < ./secret-file`.

## How long access lasts

Each J5 server checks every signed-in account with J5 Connect every hour, and once when it
starts. It signs out an account J5 Connect hasn't confirmed for a day, in a check J5 Connect
answered, or after 24 checks in a row with no answer. A restart counts as a check; time the server
spends asleep or stopped doesn't.

So someone whose account is disabled at your identity provider loses access within a day while
J5 Connect is reachable, and within 48 hours at worst while the J5 server is running. An outage
signs no one out until it has lasted 24 checks; after that, people sign in again once J5 Connect
is back. Removing someone from a server cuts them off at once.
