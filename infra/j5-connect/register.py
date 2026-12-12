"""Self-registration: a J5 server's owner signs in here, and the server gets a client of its own.

A server starts a registration, server to server, and is given a claim token only it holds. The
owner's browser signs in through this J5 Connect's own registrar client. When the account may add
servers, the client is created through Dex's API; the browser goes back to the server, which
claims the client's id and secret, or the refusal, with its token.
"""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.request
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

import clients

LISTEN = ("127.0.0.1", 5559)
DEX = "http://127.0.0.1:5556"
REGISTRAR_ID = clients.REGISTRAR_ID
CALLBACK_PATH = "/j5/registrations/callback"
SERVER_CALLBACK_PATH = "/api/j5/identity/callback"
LIFETIME = 600
# How long a finished callback answers a repeat of itself: a link-scanning or isolating proxy
# loads it before the person's own browser does (#1469).
REPEAT_WINDOW = 60
MAX_PENDING = 4096
MAX_BODY = 16 * 1024
MAX_REDIRECT_URIS = 16
SERVER_CALLBACK = re.compile(
    r"https?://([A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})*|\[[0-9A-Fa-f:.]{2,45}\])(:[0-9]{1,5})?"
    + re.escape(SERVER_CALLBACK_PATH)
)
STATE = re.compile(r"[A-Za-z0-9_-]{1,200}")


def validate_request(body):
    """The server's name, the redirect URIs to register and the one to come back to, or refused."""
    if not isinstance(body, dict):
        raise ValueError("The request must be a JSON object")
    name, uris, return_url, state = (body.get(key) for key in ("name", "redirectUris", "returnUrl", "state"))
    if not isinstance(name, str) or not name.strip() or len(name) > 200 or not name.isprintable():
        raise ValueError("name must be a nonempty printable string")
    if not isinstance(state, str) or not STATE.fullmatch(state):
        raise ValueError("state must be 1 to 200 URL-safe characters")
    if not isinstance(uris, list) or not 0 < len(uris) <= MAX_REDIRECT_URIS:
        raise ValueError(f"redirectUris must list 1 to {MAX_REDIRECT_URIS} URIs")
    for uri in uris:
        if not isinstance(uri, str) or not is_server_callback(uri):
            raise ValueError(f"Each redirect URI must be an origin followed by {SERVER_CALLBACK_PATH}")
    if return_url not in uris:
        raise ValueError("returnUrl must be one of redirectUris")
    return name.strip(), list(dict.fromkeys(uris)), return_url, state


def is_server_callback(uri):
    """
    The raw string itself, not what a parser makes of it: it is registered at Dex and sent back
    as a redirect, so a character a parser drops, such as CR or LF, must not pass.
    """
    return len(uri) <= 512 and SERVER_CALLBACK.fullmatch(uri) is not None


def allow_list_path(env):
    return os.path.join(env["XDG_DATA_HOME"], "j5-connect", "allow-list.json")


def read_allow_list(path):
    try:
        with open(path) as file:
            entries = json.load(file)
    except FileNotFoundError:
        return []
    if not isinstance(entries, list) or not all(isinstance(entry, str) for entry in entries):
        raise ValueError("The allow-list must be a JSON list of emails")
    return entries


def parse_policy(value):
    """`allow-list` (the default), `everyone`, or `group:<name>`."""
    value = value or "allow-list"
    if value in ("allow-list", "everyone"):
        return (value, None)
    if value.startswith("group:") and value[len("group:"):].strip():
        return ("group", value[len("group:"):].strip())
    raise ValueError("J5_CONNECT_REGISTER must be allow-list, everyone or group:<name>")


def allowed(policy, claims, allow_list):
    kind, group = policy
    if kind == "everyone":
        return True
    if kind == "group":
        groups = claims.get("groups")
        return isinstance(groups, list) and group in groups
    email = claims.get("email")
    if claims.get("email_verified") is not True or not isinstance(email, str):
        return False
    return email.strip().lower() in {entry.strip().lower() for entry in allow_list}


def account_label(claims):
    """How the refusal names the account: its verified email, else its name."""
    if claims.get("email_verified") is True and isinstance(claims.get("email"), str):
        return claims["email"]
    for key in ("name", "preferred_username"):
        if isinstance(claims.get(key), str) and claims[key].strip():
            return claims[key]
    return None


def id_token_claims(id_token, issuer, nonce, now):
    """
    The ID token's claims. It came straight from Dex's token endpoint over loopback, with the
    registrar's secret, so its signature needs no check (OpenID Connect Core 3.1.3.7).
    """
    try:
        payload = id_token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (IndexError, ValueError) as error:
        raise ValueError("Dex returned a malformed ID token") from error
    audience = claims.get("aud")
    audiences = audience if isinstance(audience, list) else [audience]
    if claims.get("iss") != issuer or REGISTRAR_ID not in audiences:
        raise ValueError("The ID token is not for this registrar")
    if claims.get("nonce") != nonce:
        raise ValueError("The ID token's nonce does not match")
    if not isinstance(claims.get("exp"), (int, float)) or claims["exp"] <= now:
        raise ValueError("The ID token expired")
    if not isinstance(claims.get("sub"), str) or not claims["sub"]:
        raise ValueError("The ID token names no account")
    return claims


def claim_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


class Registrations:
    """Registrations in progress, kept in memory: a restart drops them, and the owner starts again."""

    def __init__(self, env, create_client=clients.create, exchange=None, clock=time.time):
        self.issuer = env["J5_CONNECT_ISSUER"]
        self.secret = env["J5_CONNECT_REGISTRAR_SECRET"]
        self.policy = parse_policy(env.get("J5_CONNECT_REGISTER"))
        self.allow_list = allow_list_path(env)
        self.create_client = create_client
        self.exchange = exchange or self.exchange_code
        self.clock = clock
        self.lock = threading.Lock()
        self.pending = {}

    def tidy(self):
        now = self.clock()
        for key in [
            key for key, item in self.pending.items()
            if item["created"] <= now - LIFETIME
            or (item["claimed"] and item["finished"] <= now - REPEAT_WINDOW)
        ]:
            del self.pending[key]

    def start(self, body):
        name, uris, return_url, state = validate_request(body)
        registration_id = secrets.token_urlsafe(16)
        claim_token = secrets.token_urlsafe(32)
        oauth_state = secrets.token_urlsafe(32)
        nonce = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(32)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        with self.lock:
            self.tidy()
            if len(self.pending) >= MAX_PENDING:
                raise OverflowError("Too many registrations in progress")
            self.pending[registration_id] = {
                "created": self.clock(),
                "claim": claim_hash(claim_token),
                "name": name,
                "uris": uris,
                "return_url": return_url,
                "state": state,
                "oauth_state": oauth_state,
                "nonce": nonce,
                "verifier": verifier,
                "code": None,
                "done": threading.Event(),
                "finished": None,
                "result": None,
                "claimed": False,
            }
        scopes = ["openid", "email", "profile"] + (["groups"] if self.policy[0] == "group" else [])
        authorize = self.issuer + "/auth?" + urlencode({
            "client_id": REGISTRAR_ID,
            "redirect_uri": self.issuer + CALLBACK_PATH,
            "response_type": "code",
            "scope": " ".join(scopes),
            "state": oauth_state,
            "nonce": nonce,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        })
        return {"id": registration_id, "claimToken": claim_token, "authorizeUrl": authorize}

    def exchange_code(self, code, verifier):
        request = urllib.request.Request(
            DEX + "/token",
            data=urlencode({
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": self.issuer + CALLBACK_PATH,
                "code_verifier": verifier,
            }).encode(),
            headers={
                "Authorization": "Basic " + base64.b64encode(f"{REGISTRAR_ID}:{self.secret}".encode()).decode(),
                "Content-Type": "application/x-www-form-urlencoded",
            },
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            return json.load(response)["id_token"]

    def finish(self, query):
        """
        Settles the registration the browser came back with; where to send it next, or None. The
        same callback loaded again within a minute is sent the same way and settles nothing more:
        the redirect hands over nothing, as only the server's claim token claims the result.
        """
        oauth_state = (query.get("state") or [None])[0]
        if oauth_state is None or not STATE.fullmatch(oauth_state):
            return None
        code = (query.get("code") or [""])[0]
        with self.lock:
            self.tidy()
            found = next(
                ((key, item) for key, item in self.pending.items()
                 if hmac.compare_digest(item["oauth_state"], oauth_state)),
                None,
            )
            if found is None:
                return None
            registration_id, item = found
            back = item["return_url"] + "?" + urlencode({"j5-registration": registration_id, "state": item["state"]})
            repeat = item["code"] is not None
            if repeat and not hmac.compare_digest(item["code"].encode(), code.encode()):
                return None
            item["code"] = code
        if repeat:
            # A repeat that arrives while the first is still at Dex waits for it to settle.
            if not item["done"].wait(timeout=15):
                return None
            with self.lock:
                return back if self.clock() - item["finished"] <= REPEAT_WINDOW else None
        result = {"error": "failed"}
        if code:
            try:
                claims = id_token_claims(self.exchange(code, item["verifier"]), self.issuer, item["nonce"], self.clock())
                if allowed(self.policy, claims, read_allow_list(self.allow_list)):
                    client = {
                        "id": "j5-" + secrets.token_hex(8),
                        "name": item["name"],
                        "secret": secrets.token_urlsafe(32),
                        "redirectURIs": item["uris"],
                    }
                    with clients.client_write_lock():
                        if not self.create_client(client):
                            raise RuntimeError("Client ID already exists")
                    result = {"clientId": client["id"], "clientSecret": client["secret"], "subject": claims["sub"]}
                else:
                    result = {"error": "not_allowed", "account": account_label(claims)}
            except (ValueError, KeyError, OSError, RuntimeError, urllib.error.URLError) as error:
                print(f"j5-connect register: registration failed: {type(error).__name__}", flush=True)
        with self.lock:
            item["result"] = result
            item["finished"] = self.clock()
        item["done"].set()
        return back

    def claim(self, registration_id, token):
        with self.lock:
            self.tidy()
            item = self.pending.get(registration_id)
            if (item is None or item["claimed"] or not token
                    or not hmac.compare_digest(item["claim"], claim_hash(token))):
                return HTTPStatus.NOT_FOUND, {"error": "not_found"}
            if item["result"] is None:
                return HTTPStatus.CONFLICT, {"error": "pending"}
            result = item["result"]
            # Handed over once. The registration stays only to answer its callback again.
            item["claimed"] = True
            item["result"] = None
            return HTTPStatus.OK, result


def handler_for(registrations):
    class Handler(BaseHTTPRequestHandler):
        server_version = "j5-connect"
        sys_version = ""
        # A client that stalls mid-request holds its thread no longer than this.
        timeout = 30

        def log_message(self, *_args):
            pass

        def send(self, status, body=None, location=None):
            payload = b"" if body is None else (
                body.encode() if isinstance(body, str) else json.dumps(body).encode()
            )
            self.send_response(status)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            if location:
                self.send_header("Location", location)
            if body is not None:
                kind = "text/plain; charset=utf-8" if isinstance(body, str) else "application/json"
                self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def read_json(self):
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 <= length <= MAX_BODY:
                raise ValueError("The request is too large")
            try:
                return json.loads(self.rfile.read(length) or b"null")
            except RecursionError:
                raise ValueError("The request is nested too deeply") from None

        def do_POST(self):
            path = urlsplit(self.path).path
            try:
                if path == "/j5/registrations":
                    self.send(HTTPStatus.CREATED, registrations.start(self.read_json()))
                    return
                parts = path.split("/")
                if len(parts) == 5 and parts[:3] == ["", "j5", "registrations"] and parts[4] == "claim":
                    auth = self.headers.get("Authorization") or ""
                    token = auth[len("Bearer "):] if auth.startswith("Bearer ") else ""
                    self.send(*registrations.claim(parts[3], token))
                    return
                self.send(HTTPStatus.NOT_FOUND, {"error": "not_found"})
            except OverflowError:
                self.send(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "busy"})
            except ValueError as error:
                self.send(HTTPStatus.BAD_REQUEST, {"error": "invalid_request", "message": str(error)})

        def do_GET(self):
            parts = urlsplit(self.path)
            if parts.path != CALLBACK_PATH:
                self.send(HTTPStatus.NOT_FOUND, {"error": "not_found"})
                return
            location = registrations.finish(parse_qs(parts.query))
            if location is None:
                self.send(
                    HTTPStatus.BAD_REQUEST,
                    "This registration expired or was already used. Start joining again from your J5 server.\n",
                )
                return
            self.send(HTTPStatus.FOUND, location=location)

    return Handler


def main():
    registrations = Registrations(os.environ)
    ThreadingHTTPServer(LISTEN, handler_for(registrations)).serve_forever()


if __name__ == "__main__":
    main()
