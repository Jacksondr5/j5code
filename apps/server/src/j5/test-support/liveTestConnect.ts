// @effect-diagnostics nodeBuiltinImport:off globalDate:off - a stand-alone loopback OIDC issuer for the live-test rig.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

/**
 * The live-test rig's J5 Connect: a loopback OIDC issuer a test server joins by hand. Its sign-in
 * page lists the rig's invented test accounts to pick from. Run as `node liveTestConnect.ts <dir>`;
 * the directory keeps its key, secret, port and accounts, so a restart is the same J5 Connect.
 */

export const LIVE_TEST_CLIENT_ID = "live-test";

export interface LiveTestAccount {
  readonly subject: string;
  readonly name: string;
  readonly email: string;
}

/** The files the rig and the issuer share in its state directory. */
export const liveTestConnectFiles = (dir: string) => ({
  key: NodePath.join(dir, "key.json"),
  secret: NodePath.join(dir, "client-secret"),
  port: NodePath.join(dir, "port"),
  accounts: NodePath.join(dir, "accounts.json"),
});

/** The account a test person signs in with, from the name the rig was given. */
function liveTestAccount(name: string): LiveTestAccount {
  const slug =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "person";
  const subject = `${slug}-${NodeCrypto.createHash("sha256").update(name).digest("hex").slice(0, 6)}`;
  return { subject, name, email: `${subject}@example.test` };
}

function readLiveTestAccounts(file: string): ReadonlyArray<LiveTestAccount> {
  return NodeFS.existsSync(file)
    ? (JSON.parse(NodeFS.readFileSync(file, "utf8")) as ReadonlyArray<LiveTestAccount>)
    : [];
}

/** The account for a name, added to the issuer's list unless one with the same `key` is there. */
export function addLiveTestAccount(
  file: string,
  name: string,
  key: (name: string) => string,
): LiveTestAccount {
  const accounts = readLiveTestAccounts(file);
  const known = accounts.find((account) => key(account.name) === key(name));
  if (known !== undefined) return known;
  const account = liveTestAccount(name);
  NodeFS.writeFileSync(file, `${JSON.stringify([...accounts, account], null, 2)}\n`);
  return account;
}

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

interface Code {
  readonly subject: string;
  readonly nonce: string;
  readonly redirectUri: string;
  readonly challenge: string;
}

/** Answers one request; the issuer's state is closed over. */
function liveTestConnectHandler(input: {
  readonly issuer: string;
  readonly privateKey: NodeCrypto.KeyObject;
  readonly clientSecret: string;
  readonly accounts: () => ReadonlyArray<LiveTestAccount>;
}) {
  const { issuer, privateKey, clientSecret } = input;
  const publicJwk = NodeCrypto.createPublicKey(privateKey).export({ format: "jwk" });
  const codes = new Map<string, Code>();
  const random = () => NodeCrypto.randomBytes(24).toString("base64url");
  // A refresh token carries its account and a MAC, so it outlives a restart of the issuer.
  const mac = (subject: string) =>
    NodeCrypto.createHmac("sha256", clientSecret).update(subject).digest("base64url");
  const refreshTokenFor = (subject: string) =>
    `${Buffer.from(subject).toString("base64url")}.${mac(subject)}`;
  const subjectOfRefreshToken = (token: string) => {
    const [encoded, signature] = token.split(".");
    if (encoded === undefined || signature === undefined) return undefined;
    const subject = Buffer.from(encoded, "base64url").toString("utf8");
    return mac(subject) === signature ? subject : undefined;
  };

  const idToken = (account: LiveTestAccount, nonce: string | undefined) => {
    const now = Math.floor(Date.now() / 1000);
    const signed = `${base64url({ alg: "RS256", kid: "live-test", typ: "JWT" })}.${base64url({
      iss: issuer,
      sub: account.subject,
      aud: LIVE_TEST_CLIENT_ID,
      iat: now,
      exp: now + 3600,
      email: account.email,
      email_verified: true,
      name: account.name,
      ...(nonce === undefined ? {} : { nonce }),
    })}`;
    const signature = NodeCrypto.sign("sha256", Buffer.from(signed), privateKey);
    return `${signed}.${signature.toString("base64url")}`;
  };

  type Answer = {
    readonly status: number;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  };
  const json = (body: unknown, status = 200): Answer => ({
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify(body),
  });

  const tokens = (account: LiveTestAccount, nonce: string | undefined) =>
    json({
      access_token: random(),
      token_type: "bearer",
      expires_in: 3600,
      id_token: idToken(account, nonce),
      refresh_token: refreshTokenFor(account.subject),
    });

  const signInPage = (search: URLSearchParams): Answer => {
    const hidden = [...search]
      .map(
        ([name, value]) =>
          `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`,
      )
      .join("");
    const accounts = input.accounts();
    const buttons =
      accounts.length === 0
        ? "<p>No test accounts yet. Add one with the live-test script's <code>guest</code>.</p>"
        : accounts
            .map(
              (account) =>
                `<button name="subject" value="${escapeHtml(account.subject)}">${escapeHtml(account.name)} <small>${escapeHtml(account.email)}</small></button>`,
            )
            .join("");
    return {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: `<!doctype html><meta charset="utf-8"><title>Live-test J5 Connect</title>
<style>body{font:15px system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem}button{display:block;width:100%;margin:.5rem 0;padding:.6rem;text-align:left;font:inherit}small{color:#666}</style>
<h1>Live-test J5 Connect</h1><p>Sign in as:</p>
<form method="post" action="/auth/approve">${hidden}${buttons}</form>`,
    };
  };

  const token = (headers: NodeHttp.IncomingHttpHeaders, body: URLSearchParams): Answer => {
    const [id, secret] = Buffer.from((headers.authorization ?? "").replace(/^Basic /, ""), "base64")
      .toString("utf8")
      .split(":")
      .map(decodeURIComponent);
    if (id !== LIVE_TEST_CLIENT_ID || secret !== clientSecret) {
      return json({ error: "invalid_client" }, 401);
    }
    const accountOf = (subject: string | undefined) =>
      input.accounts().find((account) => account.subject === subject);
    if (body.get("grant_type") === "authorization_code") {
      const code = codes.get(body.get("code") ?? "");
      codes.delete(body.get("code") ?? "");
      const verifier = body.get("code_verifier") ?? "";
      const challenge = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
      const account = accountOf(code?.subject);
      if (
        code === undefined ||
        account === undefined ||
        code.redirectUri !== body.get("redirect_uri") ||
        code.challenge !== challenge
      ) {
        return json({ error: "invalid_grant" }, 400);
      }
      return tokens(account, code.nonce);
    }
    if (body.get("grant_type") === "refresh_token") {
      const account = accountOf(subjectOfRefreshToken(body.get("refresh_token") ?? ""));
      return account === undefined
        ? json({ error: "invalid_grant" }, 400)
        : tokens(account, undefined);
    }
    return json({ error: "unsupported_grant_type" }, 400);
  };

  return (method: string, url: URL, headers: NodeHttp.IncomingHttpHeaders, body: string) => {
    if (method === "GET" && url.pathname === "/.well-known/openid-configuration") {
      return json({
        issuer,
        authorization_endpoint: `${issuer}/auth`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/keys`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (method === "GET" && url.pathname === "/keys") {
      return json({ keys: [{ ...publicJwk, kid: "live-test", alg: "RS256", use: "sig" }] });
    }
    if (method === "GET" && url.pathname === "/auth") {
      return url.searchParams.get("client_id") === LIVE_TEST_CLIENT_ID
        ? signInPage(url.searchParams)
        : { status: 400, body: "Unknown client." };
    }
    if (method === "POST" && url.pathname === "/auth/approve") {
      const form = new URLSearchParams(body);
      const redirectUri = form.get("redirect_uri") ?? "";
      const subject = form.get("subject") ?? "";
      if (
        form.get("client_id") !== LIVE_TEST_CLIENT_ID ||
        !URL.canParse(redirectUri) ||
        !input.accounts().some((account) => account.subject === subject)
      ) {
        return { status: 400, body: "This sign-in can't go on." };
      }
      const code = random();
      codes.set(code, {
        subject,
        nonce: form.get("nonce") ?? "",
        redirectUri,
        challenge: form.get("code_challenge") ?? "",
      });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", form.get("state") ?? "");
      return { status: 302, headers: { location: back.toString() } };
    }
    if (method === "POST" && url.pathname === "/token") {
      return token(headers, new URLSearchParams(body));
    }
    return { status: 404, body: "Not found." };
  };
}

/** Reads the state directory, making what is missing, and serves on its port. */
async function serve(dir: string): Promise<void> {
  NodeFS.mkdirSync(dir, { recursive: true });
  const files = liveTestConnectFiles(dir);
  if (!NodeFS.existsSync(files.key)) {
    const { privateKey } = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    NodeFS.writeFileSync(files.key, JSON.stringify(privateKey.export({ format: "jwk" })), {
      mode: 0o600,
    });
  }
  if (!NodeFS.existsSync(files.secret)) {
    NodeFS.writeFileSync(files.secret, NodeCrypto.randomBytes(24).toString("base64url"), {
      mode: 0o600,
    });
  }
  const privateKey = NodeCrypto.createPrivateKey({
    key: JSON.parse(NodeFS.readFileSync(files.key, "utf8")) as NodeCrypto.JsonWebKey,
    format: "jwk",
  });
  const clientSecret = NodeFS.readFileSync(files.secret, "utf8").trim();
  // The port is chosen once: the server that joined knows the issuer by it.
  const port = NodeFS.existsSync(files.port)
    ? Number(NodeFS.readFileSync(files.port, "utf8").trim())
    : 0;
  let answer: ReturnType<typeof liveTestConnectHandler> | undefined;
  const server = NodeHttp.createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const answered = answer!(request.method ?? "GET", url, request.headers, body);
      response.writeHead(answered.status, answered.headers);
      response.end(answered.body);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const bound = (server.address() as { readonly port: number }).port;
  NodeFS.writeFileSync(files.port, `${String(bound)}\n`);
  const issuer = `http://127.0.0.1:${String(bound)}`;
  answer = liveTestConnectHandler({
    issuer,
    privateKey,
    clientSecret,
    accounts: () => readLiveTestAccounts(files.accounts),
  });
  process.stdout.write(`listening ${issuer}\n`);
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (dir === undefined) {
    process.stderr.write("Usage: node liveTestConnect.ts <state dir>\n");
    process.exitCode = 1;
  } else {
    serve(dir).catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
  }
}
