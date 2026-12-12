import base64
import concurrent.futures
import contextlib
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import register
from clients import validate_client
from connect import main, render_config, validate
from register import Registrations, allowed, id_token_claims, parse_policy, validate_request

ENV = {
    "J5_CONNECT_ISSUER": "https://connect.example.test",
    "J5_CONNECT_UPSTREAM_ISSUER": "https://identity.example.test",
    "J5_CONNECT_UPSTREAM_CLIENT_ID": "fixture",
    "J5_CONNECT_UPSTREAM_CLIENT_SECRET": "fixture-$-upstream",
    "POSTGRES_PASSWORD": "fixture-$-database",
    "DEX_SESSIONS_ENABLED": "false",
    "J5_CONNECT_REGISTRAR_SECRET": "fixture-registrar-secret",
}


class ConfigTest(unittest.TestCase):
    def test_templates_render(self):
        for provider in ("oidc", "google", "github"):
            with self.subTest(provider=provider):
                config = render_config(dict(ENV, J5_CONNECT_PROVIDER=provider))
                connector, = config["connectors"]
                self.assertEqual(connector["config"]["redirectURI"], ENV["J5_CONNECT_ISSUER"] + "/callback")
                self.assertEqual(connector["config"]["clientSecret"], ENV["J5_CONNECT_UPSTREAM_CLIENT_SECRET"])
                self.assertEqual(config["storage"]["config"]["password"], ENV["POSTGRES_PASSWORD"])
                # The registrar is the only client the config holds: J5 servers' live in Postgres.
                self.assertEqual(config["staticClients"], [{
                    "id": "j5-connect-registrar",
                    "name": "J5 Connect",
                    "secret": ENV["J5_CONNECT_REGISTRAR_SECRET"],
                    "redirectURIs": [ENV["J5_CONNECT_ISSUER"] + "/j5/registrations/callback"],
                }])

    def test_registration_policy(self):
        for value in (None, "allow-list", "everyone", "group:j5-admins"):
            with self.subTest(value=value):
                env = ENV if value is None else dict(ENV, J5_CONNECT_REGISTER=value)
                connector = render_config(env)["connectors"][0]
                self.assertIs(connector["config"].get("insecureEnableGroups", False), value == "group:j5-admins")
        for value in ("anyone", "group:", "allow-list,everyone"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "J5_CONNECT_REGISTER must be"):
                render_config(dict(ENV, J5_CONNECT_REGISTER=value))
        with self.assertRaisesRegex(ValueError, "needs J5_CONNECT_PROVIDER=oidc"):
            render_config(dict(ENV, J5_CONNECT_PROVIDER="github", J5_CONNECT_REGISTER="group:admins"))

    def test_oidc_issuer_namespaces_subjects(self):
        first = render_config(ENV)["connectors"][0]["id"]
        self.assertEqual(first, render_config(ENV)["connectors"][0]["id"])
        other = render_config(dict(ENV, J5_CONNECT_UPSTREAM_ISSUER="https://other.example.test"))
        self.assertNotEqual(first, other["connectors"][0]["id"])

    def test_plaintext_upstream_requires_isolated_fixture(self):
        env = dict(ENV, J5_CONNECT_UPSTREAM_ISSUER="http://upstream.localhost:5557")
        with self.assertRaisesRegex(ValueError, "must use HTTPS"):
            render_config(env)
        env["J5_CONNECT_TEST_PROFILE"] = "true"
        render_config(env)
        env["J5_CONNECT_UPSTREAM_ISSUER"] = "http://identity.example.test"
        with self.assertRaisesRegex(ValueError, "must use HTTPS"):
            render_config(env)

    def test_oidc_user_info_defaults_to_true_and_can_be_disabled(self):
        for value, expected in ((None, True), ("true", True), ("false", False)):
            with self.subTest(value=value):
                env = ENV if value is None else dict(ENV, J5_CONNECT_OIDC_GET_USER_INFO=value)
                config = render_config(env)
                self.assertIs(config["connectors"][0]["config"]["getUserInfo"], expected)
        with self.assertRaisesRegex(ValueError, "must be true or false"):
            render_config(dict(ENV, J5_CONNECT_OIDC_GET_USER_INFO="yes"))

    def test_rejects_extra_grants(self):
        config = render_config(ENV)
        config["oauth2"]["grantTypes"].append("urn:ietf:params:oauth:grant-type:token-exchange")
        with self.assertRaisesRegex(ValueError, "only authorization_code and refresh_token"):
            validate(config, "oidc", ENV)

    def test_rejects_unsupported_client_fields_and_example_secret(self):
        client = dict(id="fixture", name="J5", secret="fixture-secret", redirectURIs=["https://server.example.test/callback"])
        for overrides, error in (
            ({"trustedPeers": ["another-client"]}, "require exactly"),
            ({"public": False}, "require exactly"),
            ({"secret": "replace-with-a-random-secret"}, "Replace the example"),
        ):
            with self.subTest(overrides=overrides), self.assertRaisesRegex(ValueError, error):
                validate_client(dict(client, **overrides))

    def test_rejects_non_loopback_grpc_or_reflection(self):
        config = render_config(ENV)
        for override in ({"addr": "0.0.0.0:5558"}, {"reflection": True}):
            with self.subTest(override=override), self.assertRaisesRegex(ValueError, "loopback listener"):
                validate(dict(config, grpc=dict(config["grpc"], **override)), "oidc", ENV)

    def test_caddy_environment_excludes_credentials(self):
        paths = {"XDG_DATA_HOME": "/data", "XDG_CONFIG_HOME": "/config"}
        with patch.dict(os.environ, dict(ENV, **paths)), patch("connect.run_processes") as run:
            main()
        commands, = run.call_args.args
        _, caddy_env = commands[1]
        self.assertEqual(caddy_env, dict(paths, J5_CONNECT_HOST="connect.example.test"))
        _, register_env = commands[2]
        self.assertEqual(
            set(register_env) - {"PATH"},
            {"J5_CONNECT_ISSUER", "J5_CONNECT_REGISTRAR_SECRET", "XDG_DATA_HOME"},
        )

    def test_rejects_sessions(self):
        with self.assertRaisesRegex(ValueError, "sessions must be disabled"):
            render_config(dict(ENV, DEX_SESSIONS_ENABLED="true"))

    def test_rejects_nonzero_reuse_interval(self):
        config = render_config(ENV)
        config["expiry"]["refreshTokens"]["reuseInterval"] = "5s"
        with self.assertRaisesRegex(ValueError, "zero reuse interval"):
            validate(config, "oidc", ENV)

    def test_rejects_missing_oidc_offline_scope(self):
        with self.assertRaisesRegex(ValueError, "requires the upstream offline_access"):
            render_config(dict(ENV, J5_CONNECT_OIDC_SCOPES="profile email"))


SERVER = "https://j5.example.test/api/j5/identity/callback"
LOOPBACK = "http://localhost:3773/api/j5/identity/callback"


def id_token(**claims):
    payload = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
    return f"e30.{payload}.signature"


class RegistrationTest(unittest.TestCase):
    """Self-registration (J5 Connect AC2, AC9): only an account the policy allows gets a client."""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.now = 1000.0
        self.created = []
        self.claims = {}

    def registrations(self, policy=None, allow=()):
        allow_list = Path(self.directory.name, "j5-connect", "allow-list.json")
        allow_list.parent.mkdir(parents=True, exist_ok=True)
        allow_list.write_text(json.dumps(list(allow)))
        env = dict(ENV, XDG_DATA_HOME=self.directory.name)
        if policy:
            env["J5_CONNECT_REGISTER"] = policy

        def exchange(code, _verifier):
            self.assertEqual(code, "fixture-code")
            return id_token(**self.claims)

        def create(client):
            self.created.append(client)
            return True

        patcher = patch("register.clients.client_write_lock", return_value=contextlib.nullcontext())
        patcher.start()
        self.addCleanup(patcher.stop)
        return Registrations(env, create_client=create, exchange=exchange, clock=lambda: self.now)

    def start(self, registrations, **overrides):
        body = dict(name="Test", redirectUris=[LOOPBACK, SERVER], returnUrl=SERVER, state="server-state")
        started = registrations.start(dict(body, **overrides))
        query = parse_qs(urlsplit(started["authorizeUrl"]).query)
        self.claims = {
            "iss": ENV["J5_CONNECT_ISSUER"], "aud": "j5-connect-registrar", "sub": "fixture-subject",
            "nonce": query["nonce"][0], "exp": self.now + 60,
        }
        return started, query

    def test_rejects_redirect_uris_other_than_a_server_callback(self):
        good = dict(name="Test", redirectUris=[SERVER], returnUrl=SERVER, state="s")
        validate_request(good)
        for uris, return_url in (
            (["https://j5.example.test/elsewhere"], "https://j5.example.test/elsewhere"),
            ([SERVER + "?next=/"], SERVER + "?next=/"),
            ([SERVER + "#x"], SERVER + "#x"),
            (["https://user@j5.example.test/api/j5/identity/callback"], "https://user@j5.example.test/api/j5/identity/callback"),
            (["javascript://j5.example.test/api/j5/identity/callback"], "javascript://j5.example.test/api/j5/identity/callback"),
            (["https:///api/j5/identity/callback"], "https:///api/j5/identity/callback"),
            ([SERVER], LOOPBACK),
            ([f"https://j5-{index}.example.test/api/j5/identity/callback" for index in range(17)], SERVER),
            # What a URL parser drops or tolerates must not reach Dex or a redirect's headers.
            *(([uri], uri) for uri in (
                "https://a.example\r\nX-Injected:1234/api/j5/identity/callback",
                "https://[v1.\r\nSet-Cookie: sid=abc\r\nX: ]/api/j5/identity/callback",
                "\r\n\r\nhttps://j5.example.test/api/j5/identity/callback",
                "https://j5.exa\tmple.test/api/j5/identity/callback",
                "https://j5 .example.test/api/j5/identity/callback",
                "https://evil.example\\.good.example/api/j5/identity/callback",
                "HTTPS://j5.example.test/api/j5/identity/callback",
                "https://j5.example.test:3773/api/j5/identity/callback/",
                "https://" + "a." * 300 + "test/api/j5/identity/callback",
            )),
        ):
            with self.subTest(uris=uris), self.assertRaises(ValueError):
                validate_request(dict(good, redirectUris=uris, returnUrl=return_url))
        validate_request(dict(good, redirectUris=["http://[::1]:3773/api/j5/identity/callback"],
                              returnUrl="http://[::1]:3773/api/j5/identity/callback"))
        for state in ("", "a\r\nb", "é", "a" * 201):
            with self.subTest(state=state), self.assertRaises(ValueError):
                validate_request(dict(good, state=state))

    def test_a_callback_with_a_state_that_is_not_url_safe_settles_nothing(self):
        registrations = self.registrations(policy="everyone")
        self.start(registrations)
        for state in ("é", "a\r\nb", ""):
            with self.subTest(state=state):
                self.assertIsNone(registrations.finish({"state": [state], "code": ["fixture-code"]}))

    def test_policy(self):
        verified = {"sub": "s", "email": "Ada@Example.test", "email_verified": True, "groups": ["j5-admins"]}
        allow_list = ["ada@example.test"]
        self.assertTrue(allowed(parse_policy(None), verified, allow_list))
        self.assertFalse(allowed(parse_policy(None), verified, []))
        self.assertFalse(allowed(parse_policy(None), dict(verified, email_verified=False), allow_list))
        self.assertTrue(allowed(parse_policy("everyone"), {"sub": "s"}, []))
        self.assertTrue(allowed(parse_policy("group:j5-admins"), verified, []))
        self.assertFalse(allowed(parse_policy("group:j5-owners"), verified, []))
        self.assertFalse(allowed(parse_policy("group:j5-admins"), {"sub": "s"}, []))

    def test_allowed_account_registers_and_the_server_claims_once(self):
        registrations = self.registrations(allow=["ada@example.test"])
        started, query = self.start(registrations)
        self.assertEqual(query["client_id"], ["j5-connect-registrar"])
        self.assertEqual(query["redirect_uri"], [ENV["J5_CONNECT_ISSUER"] + "/j5/registrations/callback"])
        self.assertEqual(registrations.claim(started["id"], started["claimToken"])[1], {"error": "pending"})
        self.claims.update(email="ada@example.test", email_verified=True)
        back = registrations.finish({"state": query["state"], "code": ["fixture-code"]})
        self.assertEqual(
            back, SERVER + "?" + urlencode({"j5-registration": started["id"], "state": "server-state"})
        )
        client, = self.created
        self.assertEqual(client["redirectURIs"], [LOOPBACK, SERVER])
        self.assertEqual(client["name"], "Test")
        # The same callback loaded again is sent back the same way and makes nothing more (#1469).
        self.assertEqual(registrations.finish({"state": query["state"], "code": ["fixture-code"]}), back)
        self.assertIsNone(registrations.finish({"state": query["state"], "code": ["another-code"]}))
        self.assertEqual(len(self.created), 1)
        self.assertEqual(registrations.claim(started["id"], "not-the-token")[1], {"error": "not_found"})
        status, claimed = registrations.claim(started["id"], started["claimToken"])
        self.assertEqual((status, claimed), (200, {"clientId": client["id"], "clientSecret": client["secret"], "subject": "fixture-subject"}))
        self.assertEqual(registrations.claim(started["id"], started["claimToken"])[1], {"error": "not_found"})
        self.assertEqual(registrations.finish({"state": query["state"], "code": ["fixture-code"]}), back)
        self.now += register.REPEAT_WINDOW
        self.assertIsNone(registrations.finish({"state": query["state"], "code": ["fixture-code"]}))
        self.assertEqual(registrations.pending, {})

    def test_a_repeat_while_the_first_is_at_dex_waits_for_it(self):
        registrations = self.registrations(policy="everyone")
        started, query = self.start(registrations)
        at_dex, answer = threading.Event(), threading.Event()
        exchange = registrations.exchange

        def slow_exchange(code, verifier):
            at_dex.set()
            answer.wait()
            return exchange(code, verifier)

        waiting = threading.Event()

        class Done(threading.Event):
            def wait(self, timeout=None):
                waiting.set()
                return super().wait(timeout)

        registrations.exchange = slow_exchange
        registrations.pending[started["id"]]["done"] = Done()
        callback = {"state": query["state"], "code": ["fixture-code"]}
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            try:
                first = pool.submit(registrations.finish, callback)
                at_dex.wait()
                repeat = pool.submit(registrations.finish, callback)
                # A repeat that returns without waiting releases the first too, and fails below.
                repeat.add_done_callback(lambda _: waiting.set())
                waiting.wait()
            finally:
                answer.set()
            self.assertIsNotNone(first.result())
            self.assertEqual(repeat.result(), first.result())
        self.assertEqual(len(self.created), 1)
        self.assertIn("clientId", registrations.claim(started["id"], started["claimToken"])[1])

    def test_refused_account_gets_no_client(self):
        registrations = self.registrations(allow=["ada@example.test"])
        started, query = self.start(registrations)
        self.claims.update(email="grace@example.test", email_verified=True)
        registrations.finish({"state": query["state"], "code": ["fixture-code"]})
        self.assertEqual(self.created, [])
        self.assertEqual(
            registrations.claim(started["id"], started["claimToken"]),
            (200, {"error": "not_allowed", "account": "grace@example.test"}),
        )

    def test_unverified_email_is_not_named_and_not_allowed(self):
        registrations = self.registrations(allow=["grace@example.test"])
        started, query = self.start(registrations)
        self.claims.update(email="grace@example.test", email_verified=False, name="Grace Hopper")
        registrations.finish({"state": query["state"], "code": ["fixture-code"]})
        self.assertEqual(
            registrations.claim(started["id"], started["claimToken"])[1],
            {"error": "not_allowed", "account": "Grace Hopper"},
        )

    def test_cancelled_or_invalid_sign_in_fails_without_a_client(self):
        registrations = self.registrations(policy="everyone")
        for tamper in ({"error": ["access_denied"]}, {"aud": "another-client"}, {"nonce": "replayed"}, {"exp": 0}):
            with self.subTest(tamper=tamper):
                started, query = self.start(registrations)
                query_back = {"state": query["state"]}
                if "error" in tamper:
                    query_back.update(tamper)
                else:
                    query_back["code"] = ["fixture-code"]
                    self.claims.update(tamper)
                registrations.finish(query_back)
                self.assertEqual(registrations.claim(started["id"], started["claimToken"])[1], {"error": "failed"})
        self.assertEqual(self.created, [])

    def test_registrations_expire(self):
        registrations = self.registrations(policy="everyone")
        started, query = self.start(registrations)
        self.now += register.LIFETIME
        self.assertIsNone(registrations.finish({"state": query["state"], "code": ["fixture-code"]}))
        self.assertEqual(registrations.claim(started["id"], started["claimToken"])[1], {"error": "not_found"})
        self.assertEqual(self.created, [])

    def test_id_token_claims(self):
        claims = {"iss": "https://c.test", "aud": "j5-connect-registrar", "sub": "s", "nonce": "n", "exp": 10}
        self.assertEqual(id_token_claims(id_token(**claims), "https://c.test", "n", 5)["sub"], "s")
        for tamper in ({"iss": "https://other.test"}, {"aud": "x"}, {"nonce": "m"}, {"exp": 5}, {"sub": ""}):
            with self.subTest(tamper=tamper), self.assertRaises(ValueError):
                id_token_claims(id_token(**dict(claims, **tamper)), "https://c.test", "n", 5)


if __name__ == "__main__":
    unittest.main()
