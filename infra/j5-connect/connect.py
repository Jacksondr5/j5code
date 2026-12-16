import hashlib
import json
import os
import re
import secrets
import signal
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from clients import DEX_GRPC_ADDRESS
from register import CALLBACK_PATH, REGISTRAR_ID, parse_policy

ROOT = Path(__file__).resolve().parent


def required(env, name):
    if not env.get(name):
        raise ValueError(f"{name} is required")
    return env[name]


def render_template(value, env):
    if isinstance(value, dict):
        return {key: render_template(item, env) for key, item in value.items()}
    if isinstance(value, list):
        return [render_template(item, env) for item in value]
    if isinstance(value, str) and value.startswith("$"):
        return required(env, value[1:])
    return value


def validate(config, provider, env):
    if config.get("grpc") != {"addr": DEX_GRPC_ADDRESS, "reflection": False}:
        raise ValueError("Dex gRPC must use the loopback listener with reflection off")
    if env.get("DEX_SESSIONS_ENABLED") != "false" or "sessions" in config:
        raise ValueError("Dex sessions must be disabled")
    grants = config["oauth2"].get("grantTypes", [])
    if sorted(grants) != ["authorization_code", "refresh_token"]:
        raise ValueError("Dex must allow only authorization_code and refresh_token grants")
    refresh = config["expiry"]["refreshTokens"]
    window = re.fullmatch(r"([1-9][0-9]?)s", str(refresh.get("reuseInterval")))
    if not window or int(window[1]) > 60 or refresh.get("disableRotation", False):
        raise ValueError("Dex refresh must rotate tokens with a reuse interval from 1s to 60s")

    connector, = config["connectors"]
    if connector["type"] != provider:
        raise ValueError("Dex connector type must match J5_CONNECT_PROVIDER")
    scopes = connector["config"].get("scopes", [])
    if provider == "oidc" and "offline_access" not in scopes:
        raise ValueError("OIDC requires the upstream offline_access scope")


def render_config(env):
    issuer = required(env, "J5_CONNECT_ISSUER")
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+(?::[0-9]+)?", issuer):
        raise ValueError("J5_CONNECT_ISSUER must be an HTTPS origin without a trailing slash")
    provider = env.get("J5_CONNECT_PROVIDER", "oidc")
    if provider not in ("oidc", "github", "google"):
        raise ValueError("J5_CONNECT_PROVIDER must be oidc, github or google")
    values = dict(env, J5_CONNECT_CALLBACK=issuer + "/callback")
    config = render_template(json.loads((ROOT / "dex.json").read_text()), values)
    connector = json.loads((ROOT / "connectors" / f"{provider}.json").read_text())
    connector = render_template(connector, values)
    if provider == "oidc":
        upstream = connector["config"]["issuer"]
        parsed = urlsplit(upstream)
        fixture = env.get("J5_CONNECT_TEST_PROFILE") == "true" and re.fullmatch(
            r"http://upstream\.localhost:[0-9]+", upstream
        )
        if not fixture and (parsed.scheme != "https" or not parsed.hostname):
            raise ValueError("J5_CONNECT_UPSTREAM_ISSUER must use HTTPS")
        connector["id"] = "oidc-" + hashlib.sha256(upstream.encode()).hexdigest()
        user_info = env.get("J5_CONNECT_OIDC_GET_USER_INFO", "true")
        if user_info not in ("true", "false"):
            raise ValueError("J5_CONNECT_OIDC_GET_USER_INFO must be true or false")
        connector["config"]["getUserInfo"] = user_info == "true"
        if env.get("J5_CONNECT_OIDC_SCOPES"):
            connector["config"]["scopes"] = env["J5_CONNECT_OIDC_SCOPES"].split()
    policy = parse_policy(env.get("J5_CONNECT_REGISTER"))
    if policy[0] == "group":
        if provider != "oidc":
            raise ValueError("J5_CONNECT_REGISTER=group:<name> needs J5_CONNECT_PROVIDER=oidc")
        # Dex passes the provider's groups claim on only when told to.
        connector["config"]["insecureEnableGroups"] = True
    config["connectors"] = [connector]
    config["staticClients"] = [{
        "id": REGISTRAR_ID,
        "name": "J5 Connect",
        "secret": required(env, "J5_CONNECT_REGISTRAR_SECRET"),
        "redirectURIs": [issuer + CALLBACK_PATH],
    }]
    validate(config, provider, env)
    return config


def run_processes(commands):
    processes = []

    def stop(_signal, _frame):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        for command, env in commands:
            processes.append(subprocess.Popen(command, env=env))
        pid, status = os.wait()
        exited = next(process for process in processes if process.pid == pid)
        exited.returncode = os.waitstatus_to_exitcode(status)
        raise SystemExit(f"{exited.args[0]} exited ({exited.returncode})")
    finally:
        for process in processes:
            process.terminate()
        for process in processes:
            process.wait()


def main():
    # The registrar's secret lives only as long as this start; a registration in progress is
    # started again after a restart.
    env = dict(os.environ, J5_CONNECT_REGISTRAR_SECRET=secrets.token_urlsafe(32))
    try:
        config = render_config(env)
    except (ValueError, KeyError) as error:
        raise SystemExit(f"Invalid J5 Connect config: {error}") from None
    caddy_env = {
        "J5_CONNECT_HOST": urlsplit(config["issuer"]).hostname,
        "XDG_DATA_HOME": env["XDG_DATA_HOME"],
        "XDG_CONFIG_HOME": env["XDG_CONFIG_HOME"],
    }
    register_env = {
        key: env[key]
        for key in (
            "J5_CONNECT_ISSUER", "J5_CONNECT_REGISTER", "J5_CONNECT_REGISTRAR_SECRET", "XDG_DATA_HOME", "PATH",
        )
        if key in env
    }
    with tempfile.NamedTemporaryFile(mode="w", suffix=".json") as dex_config:
        json.dump(config, dex_config)
        dex_config.flush()
        run_processes(
            [
                (["dex", "serve", dex_config.name], os.environ),
                (["/usr/bin/caddy", "run", "--config", str(ROOT / "Caddyfile")], caddy_env),
                (["python3", str(ROOT / "register.py")], register_env),
            ],
        )


if __name__ == "__main__":
    main()
