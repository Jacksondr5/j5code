"""Exercise the Docker Compose test profile with generated OIDC state and PKCE."""

import base64
import hashlib
import json
import secrets
import subprocess
import sys
import tempfile
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit

CALLBACK = "http://localhost/callback"
CLIENT = "j5-live-fixture"
UPDATED_CALLBACK = "http://localhost/updated-callback"
SERVER_CALLBACK = "http://localhost:3773/api/j5/identity/callback"
REUSE_INTERVAL = json.loads(Path(__file__).parents[1].joinpath("dex.json").read_text())["expiry"]["refreshTokens"]["reuseInterval"]
REUSE_SECONDS = int(REUSE_INTERVAL.removesuffix("s"))


class LoginForm(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.action = None
        self.inputs = {}
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "form":
            self.action = attrs.get("action", "")
        if tag == "input" and "name" in attrs:
            self.inputs[attrs["name"]] = attrs.get("value", "")


class VisibleText(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.text = []
        self.hidden = 0
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        self.hidden += tag in ("script", "style")
        self.text += [value for name, value in attrs if name in ("alt", "placeholder") and value]

    def handle_endtag(self, tag):
        self.hidden -= tag in ("script", "style")

    def handle_data(self, data):
        if not self.hidden:
            self.text.append(data)


def run(*args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(f"{args[0]} exited with status {result.returncode}")
    return result.stdout.strip()


def test_offboarding(compose, directory):
    subprocess.run(
        [*compose, "exec", "-T", "postgres", "psql", "-v", "ON_ERROR_STOP=1", "-U", "connect", "-d", "upstream"],
        input=Path(__file__).with_name("upstream-user.sql").read_text(),
        stdout=subprocess.DEVNULL,
        text=True,
        check=True,
    )
    issuer = run(*compose, "exec", "-T", "connect", "printenv", "J5_CONNECT_ISSUER")
    upstream = run(*compose, "exec", "-T", "connect", "printenv", "J5_CONNECT_UPSTREAM_ISSUER")
    ca = directory / "root.crt"
    ca.write_text(run(*compose, "exec", "-T", "connect", "cat", "/data/caddy/pki/authorities/local/root.crt") + "\n")
    cookies = directory / "cookies"
    body = directory / "body"

    def request(url, data=None, basic=None, json_body=None, bearer=None):
        if not url.startswith((issuer + "/", upstream + "/")):
            raise RuntimeError("Unexpected redirect outside the fixture")
        args = [
            "curl", "--silent", "--show-error", "--max-time", "15", "--noproxy", "*",
            "--cacert", str(ca), "--cookie", str(cookies), "--cookie-jar", str(cookies),
            "--output", str(body), "--write-out", "%{http_code}\n%{redirect_url}",
        ]
        if data is not None:
            args += ["--data", urlencode(data)]
        if json_body is not None:
            args += ["--header", "Content-Type: application/json", "--data-binary", json.dumps(json_body)]
        if bearer is not None:
            args += ["--header", f"Authorization: Bearer {bearer}", "--request", "POST"]
        if basic:
            args += ["--user", basic]
        status, _, redirect = run(*args, url).partition("\n")
        return int(status), body.read_text(errors="replace"), redirect

    def clients(*args):
        return run(*compose, "exec", "-T", "connect", "j5-connect", "clients", *args)

    def token(grant_type, **fields):
        status, payload, _ = request(
            issuer + "/token", dict(fields, grant_type=grant_type), f"{CLIENT}:{client_secret}"
        )
        return status, json.loads(payload)

    def authorization_url(callback, **fields):
        return issuer + "/auth?" + urlencode(dict(
            client_id=CLIENT, redirect_uri=callback, response_type="code",
            scope="openid email profile offline_access", **fields,
        ))

    status, payload, _ = request(issuer + "/.well-known/openid-configuration")
    assert status == 200 and json.loads(payload)["issuer"] == issuer, "Issuer discovery failed"
    print("OIDC discovery over Caddy TLS: HTTP 200, issuer matches")

    status, _, redirect = request(issuer + "/")
    assert status == 302 and redirect.rstrip("/") == "https://j5.codes", f"Root returned HTTP {status}"
    for path in ("/auth", "/device"):
        _, html, _ = request(issuer + path)
        text = " ".join(VisibleText(html).text)
        assert "J5 Connect" in text and "dex" not in text.lower(), f"{path} doesn't read as J5 Connect"
    for path in ("/theme/styles.css", "/theme/logo.svg", "/theme/favicon.png"):
        status, _, _ = request(issuer + path)
        assert status == 200, f"{path} returned HTTP {status}"
    print("Root redirects to j5.codes; the error and device pages say J5 Connect, not Dex; the theme is served")

    def follow_sign_in(url, callback_uri):
        """Signs in as the fixture account, following redirects until one reaches `callback_uri`."""
        for _ in range(16):
            status, html, redirect = request(url)
            if status == 200:
                form = LoginForm(html)
                fields = form.inputs
                if "password" in fields and url.startswith(upstream + "/"):
                    fields.update(login="ada@example.test", password="fixture-password")
                elif "approval" in fields:
                    fields["approval"] = "approve"
                else:
                    raise RuntimeError(f"Unexpected form at {urlsplit(url).path}")
                status, _, redirect = request(urljoin(url, form.action), fields)
            assert redirect, f"Sign-in did not redirect (HTTP {status})"
            if redirect.startswith(callback_uri + "?"):
                return parse_qs(urlsplit(redirect).query)
            url = redirect
        raise RuntimeError("Sign-in did not reach the callback")

    def sign_in(callback_uri):
        verifier = secrets.token_urlsafe(32)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        state = secrets.token_urlsafe(32)
        nonce = secrets.token_urlsafe(32)
        url = authorization_url(callback_uri, state=state, nonce=nonce,
                                code_challenge=challenge, code_challenge_method="S256")
        callback = follow_sign_in(url, callback_uri)
        assert callback.get("state") == [state] and "code" in callback, "Invalid OIDC callback"

        status, tokens = token(
            "authorization_code", code=callback["code"][0], redirect_uri=callback_uri, code_verifier=verifier
        )
        assert status == 200 and tokens.get("id_token") and tokens.get("refresh_token"), "Code exchange failed"
        return tokens

    assert json.loads(clients("list")) == [], "Connect did not start with an empty client list"

    def register():
        """A J5 server's self-registration, with the fixture account signing in as its owner."""
        server_state = secrets.token_urlsafe(16)
        status, payload, _ = request(issuer + "/j5/registrations", json_body={
            "name": "Live test server", "redirectUris": [SERVER_CALLBACK],
            "returnUrl": SERVER_CALLBACK, "state": server_state,
        })
        assert status == 201, f"Registration did not start (HTTP {status})"
        started = json.loads(payload)
        back = follow_sign_in(started["authorizeUrl"], SERVER_CALLBACK)
        assert back == {"j5-registration": [started["id"]], "state": [server_state]}, "Wrong return"
        claim_url = f"{issuer}/j5/registrations/{started['id']}/claim"
        status, _, _ = request(claim_url, bearer="not-the-claim-token")
        assert status == 404, f"A wrong claim token returned HTTP {status}"
        status, payload, _ = request(claim_url, bearer=started["claimToken"])
        assert status == 200, f"Claim returned HTTP {status}"
        return json.loads(payload)

    refused = register()
    assert refused == {"error": "not_allowed", "account": "ada@example.test"}, "Expected a refusal"
    assert json.loads(clients("list")) == [], "A refused account registered a client"
    print("Self-registration by an account off the allow-list: refused, no client created")

    run(*compose, "exec", "-T", "connect", "j5-connect", "allow", "add", "Ada@Example.test")
    assert json.loads(run(*compose, "exec", "-T", "connect", "j5-connect", "allow", "list")) == ["ada@example.test"]
    registered = register()
    assert set(registered) == {"clientId", "clientSecret", "subject"}, "Expected a client"
    assert json.loads(clients("list")) == [{"id": registered["clientId"], "redirectURIs": [SERVER_CALLBACK]}]
    verifier = secrets.token_urlsafe(32)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    callback = follow_sign_in(issuer + "/auth?" + urlencode(dict(
        client_id=registered["clientId"], redirect_uri=SERVER_CALLBACK, response_type="code",
        scope="openid email profile offline_access", state="s", nonce="n",
        code_challenge=challenge, code_challenge_method="S256",
    )), SERVER_CALLBACK)
    status, payload, _ = request(issuer + "/token", dict(
        grant_type="authorization_code", code=callback["code"][0], redirect_uri=SERVER_CALLBACK,
        code_verifier=verifier,
    ), f"{registered['clientId']}:{registered['clientSecret']}")
    assert status == 200 and json.loads(payload).get("refresh_token"), "The registered client can't sign in"
    clients("remove", "--id", registered["clientId"])
    run(*compose, "exec", "-T", "connect", "j5-connect", "allow", "remove", "ada@example.test")
    print("Self-registration by an allowed account: client created and signs in (secret redacted)")

    client_secret = clients("add", "--id", CLIENT, "--name", "Live test client", "--redirect-uri", CALLBACK)
    assert len(client_secret) >= 32, "Generated secret missing"
    assert {"id": CLIENT, "redirectURIs": [CALLBACK]} in json.loads(clients("list"))
    print("Registered and listed a live J5 client (secret redacted)")
    tokens = sign_in(CALLBACK)
    print("Upstream password sign-in and PKCE code exchange: HTTP 200 (tokens redacted)")

    unchanged = subprocess.run(
        [*compose, "exec", "-T", "connect", "j5-connect", "clients", "rotate",
         "--id", CLIENT, "--secret-file", "-"],
        input=client_secret + "\n", text=True, capture_output=True,
    )
    assert unchanged.returncode == 1 and "must differ from the current secret" in unchanged.stderr
    assert not unchanged.stdout
    print("Rejected an unchanged secret supplied on stdin")
    status, refreshed = token("refresh_token", refresh_token=tokens["refresh_token"])
    assert status == 200 and refreshed.get("refresh_token") == tokens["refresh_token"], "Initial refresh failed"
    print(f"Refresh within {REUSE_INTERVAL} of sign-in: HTTP 200 with the same token (tokens redacted)")

    clients("update", "--id", CLIENT, "--redirect-uri", UPDATED_CALLBACK)
    assert {"id": CLIENT, "redirectURIs": [UPDATED_CALLBACK]} in json.loads(clients("list"))
    status, _, redirect = request(authorization_url(CALLBACK))
    assert status == 302 and redirect.startswith(issuer + "/auth/"), "Expected connector selection"
    status, _, redirect = request(redirect)
    assert status == 400 and not redirect, f"Old redirect URI returned HTTP {status}"
    print("Updated client redirect URI live. Old URI refused with HTTP 400")

    rotated = subprocess.run(
        [*compose, "exec", "-T", "connect", "j5-connect", "clients", "rotate", "--id", CLIENT],
        text=True, capture_output=True, check=True,
    )
    assert "j5 auth connect join" in rotated.stderr and "within a day" in rotated.stderr
    rotated_secret = rotated.stdout.strip()
    assert rotated_secret != client_secret and len(rotated_secret) >= 32
    status, _ = token("refresh_token", refresh_token=refreshed["refresh_token"])
    assert status == 401, f"Previous client secret returned HTTP {status}"
    client_secret = rotated_secret
    status, refreshed = token("refresh_token", refresh_token=refreshed["refresh_token"])
    assert status == 200 and refreshed.get("refresh_token"), "Existing refresh token failed after rotation"
    print("Existing refresh token survived secret rotation. Old secret refused with HTTP 401")
    refreshed = sign_in(UPDATED_CALLBACK)
    used_at = time.monotonic()
    print("Sign-in at updated redirect URI: HTTP 200 (tokens redacted)")

    def after_reuse_interval():
        """Waits until Dex's reuse interval since the token was last used has passed."""
        time.sleep(max(0, used_at + REUSE_SECONDS + 1 - time.monotonic()))

    after_reuse_interval()
    obsolete = refreshed["refresh_token"]
    status, refreshed = token("refresh_token", refresh_token=obsolete)
    used_at = time.monotonic()
    assert status == 200 and refreshed.get("refresh_token"), "Refresh after the reuse interval failed"
    assert refreshed["refresh_token"] != obsolete, "Refresh token did not rotate"
    print(f"Refresh {REUSE_INTERVAL} after sign-in, with upstream account present: HTTP 200, token rotated")
    status, retried = token("refresh_token", refresh_token=obsolete)
    assert status == 200 and retried.get("refresh_token") == refreshed["refresh_token"], "Lost reply not recovered"
    print(f"Previous token within {REUSE_INTERVAL} of rotating (a lost reply): HTTP 200 with the current token")
    after_reuse_interval()
    status, payload = token("refresh_token", refresh_token=obsolete)
    assert status == 400 and payload.get("error") == "invalid_grant", f"Previous token returned HTTP {status}"
    print(f"Previous token {REUSE_INTERVAL} after rotating: HTTP 400 invalid_grant")

    deleted = run(
        *compose, "exec", "-T", "postgres", "psql", "-v", "ON_ERROR_STOP=1",
        "-U", "connect", "-d", "upstream", "-c", "DELETE FROM password WHERE email = 'ada@example.test'",
    )
    assert deleted == "DELETE 1", "Fixture account was not deleted"
    print("Deleted one account from the upstream Dex password store")

    status, payload = token("refresh_token", refresh_token=refreshed["refresh_token"])
    assert status == 500 and payload == {"error": "invalid_request"}, "Unexpected offboarding response"
    print('Refresh after deletion: HTTP 500 {"error":"invalid_request"}')
    status, _, _ = request(upstream + "/.well-known/openid-configuration")
    assert status == 200, "Upstream stopped responding during offboarding"
    print("Upstream OIDC discovery after deletion: HTTP 200")

    clients("remove", "--id", CLIENT)
    assert all(client["id"] != CLIENT for client in json.loads(clients("list")))
    status, _, redirect = request(authorization_url(UPDATED_CALLBACK))
    assert status in (400, 404) and not redirect, f"Removed client returned HTTP {status}"
    print(f"Removed client live. Subsequent sign-in refused with HTTP {status}")



if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        test_offboarding(sys.argv[1:], Path(directory))
