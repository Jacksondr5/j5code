#!/usr/bin/env python3

import argparse
import fcntl
import json
import os
import re
import secrets
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEX_GRPC_ADDRESS = "127.0.0.1:5558"
REGISTRAR_ID = "j5-connect-registrar"
EXAMPLE_SECRET = "replace-with-a-random-secret"


def validate_client(client):
    if not isinstance(client, dict) or set(client) != {"id", "name", "secret", "redirectURIs"}:
        raise ValueError("J5 clients require exactly id, name, secret and redirectURIs")
    for key in ("id", "name", "secret"):
        if not isinstance(client[key], str) or not client[key].strip():
            raise ValueError(f"Client {key} must be nonempty")
    if client["secret"] == EXAMPLE_SECRET:
        raise ValueError("Replace the example J5 client secret with a generated secret")
    validate_redirects(client["redirectURIs"])


def validate_redirects(redirects):
    if not isinstance(redirects, list) or not redirects or not all(
        isinstance(uri, str) and uri.strip() for uri in redirects
    ):
        raise ValueError("Each J5 client requires at least one explicit redirect URI")


def rpc(method, fields):
    result = subprocess.run(
        [
            "grpcurl", "-plaintext", "-max-time", "5",
            "-import-path", str(ROOT), "-proto", "dex-api.proto",
            "-d", "@", DEX_GRPC_ADDRESS, "api.Dex/" + method,
        ],
        input=json.dumps(fields), capture_output=True, text=True,
    )
    if result.returncode:
        raise RuntimeError(f"Dex {method} failed (grpcurl exit {result.returncode})")
    return json.loads(result.stdout)


def create(client):
    validate_client(client)
    request = dict(client)
    request["redirectUris"] = request.pop("redirectURIs")
    return not rpc("CreateClient", {"client": request}).get("alreadyExists", False)


def delete(client_id):
    if rpc("DeleteClient", {"id": client_id}).get("notFound"):
        raise ValueError("Client does not exist")


def get(client_id):
    client = rpc("GetClient", {"id": client_id})["client"]
    return {
        "id": client["id"],
        "name": client["name"],
        "secret": client["secret"],
        "redirectURIs": client["redirectUris"],
    }


def read_secret(path):
    if path is None:
        return secrets.token_urlsafe(32)
    value = sys.stdin.read() if path == "-" else Path(path).read_text()
    return value.rstrip("\r\n")


def rotate(client_id, secret):
    previous = get(client_id)
    replacement = dict(previous, secret=secret)
    validate_client(replacement)
    if secret == previous["secret"]:
        raise ValueError("The new secret must differ from the current secret")
    delete(client_id)
    if not create(replacement):
        raise RuntimeError("Client already exists")


@contextmanager
def client_write_lock():
    with Path("/tmp/j5-connect-clients.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def allow_list_path():
    return Path(os.environ["XDG_DATA_HOME"]) / "j5-connect" / "allow-list.json"


def change_allow_list(action, email):
    """Adds or removes one email; a registration reads the file afresh, so it applies at once."""
    path = allow_list_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with client_write_lock():
        entries = json.loads(path.read_text()) if path.exists() else []
        key = email.strip().lower()
        if action == "add":
            if not re.fullmatch(r"[^@\s]+@[^@\s]+", key):
                raise ValueError("Give the account's email")
            if key in entries:
                return
            entries = sorted([*entries, key])
        else:
            if key not in entries:
                raise ValueError("That email is not on the allow-list")
            entries = [entry for entry in entries if entry != key]
        partial = path.with_suffix(".tmp")
        partial.write_text(json.dumps(entries, indent=2) + "\n")
        partial.replace(path)


def main():
    parser = argparse.ArgumentParser(prog="j5-connect")
    groups = parser.add_subparsers(dest="group", required=True)
    allow = groups.add_parser("allow").add_subparsers(dest="action", required=True)
    for action in ("add", "remove"):
        allow.add_parser(action).add_argument("email")
    allow.add_parser("list")
    commands = groups.add_parser("clients").add_subparsers(dest="action", required=True)
    add = commands.add_parser("add")
    add.add_argument("--name", required=True)
    update = commands.add_parser("update")
    remove = commands.add_parser("remove")
    rotation = commands.add_parser("rotate")
    commands.add_parser("list")
    for command in (add, update, remove, rotation):
        command.add_argument("--id", required=True)
    for command in (add, update):
        command.add_argument("--redirect-uri", action="append", required=True)
    for command in (add, rotation):
        command.add_argument("--secret-file", help="read from a file or - for stdin; defaults to a generated secret")
    args = parser.parse_args()

    try:
        if args.group == "allow":
            if args.action == "list":
                path = allow_list_path()
                print(json.dumps(json.loads(path.read_text()) if path.exists() else [], indent=2))
            else:
                change_allow_list(args.action, args.email)
            return
        if args.action == "list":
            clients = rpc("ListClients", {}).get("clients", [])
            print(json.dumps([
                {"id": client["id"], "redirectURIs": client.get("redirectUris", [])}
                for client in sorted(clients, key=lambda item: item["id"])
                # The image's own client for self-registration, which no operator manages.
                if client["id"] != REGISTRAR_ID
            ], indent=2))
            return
        if not args.id.strip():
            raise ValueError("Client id must be nonempty")
        if args.action in ("add", "rotate"):
            secret = read_secret(args.secret_file)
        with client_write_lock():
            if args.action == "add":
                if not create(dict(id=args.id, name=args.name, secret=secret, redirectURIs=args.redirect_uri)):
                    raise ValueError("Client ID already exists")
            elif args.action == "rotate":
                rotate(args.id, secret)
            elif args.action == "update":
                validate_redirects(args.redirect_uri)
                if rpc("UpdateClient", {"id": args.id, "redirectUris": args.redirect_uri}).get("notFound"):
                    raise ValueError("Client does not exist")
            else:
                delete(args.id)
        if args.action == "rotate":
            print(
                "Give the new secret to the server's owner. They must run `j5 auth connect join` again "
                "with it, or signed-in people are signed out within a day.",
                file=sys.stderr,
            )
        if args.action in ("add", "rotate") and args.secret_file is None:
            print(secret)
    except (ValueError, OSError, RuntimeError) as error:
        parser.exit(1, f"j5-connect: {error}\n")


if __name__ == "__main__":
    main()
