// @effect-diagnostics nodeBuiltinImport:off - synchronous SHA-256 hashing for note digests.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

/** Shared path-containment and content-safety helpers reused by Artifacts and Memory Vaults. */
export const isPathWithin = (path: Path.Path, parent: string, candidate: string): boolean => {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

export const looksBinary = (bytes: Uint8Array): boolean => {
  const inspected = bytes.subarray(0, Math.min(bytes.byteLength, 8_192));
  return inspected.some((byte) => byte === 0);
};

export const sha256Hex = (value: string | Uint8Array): string =>
  NodeCrypto.createHash("sha256").update(value).digest("hex");

/** Normalize a vault-relative path, returning `null` if it contains null bytes, is empty, absolute, or escapes root. */
export const normalizeSafeRelativePath = (path: Path.Path, raw: string): string | null => {
  if (raw.includes("\0")) return null;
  const normalized = raw.replaceAll("\\", "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (raw.startsWith("/") || raw.startsWith("\\") || path.isAbsolute(raw)) return null;
  if (normalized.trim().length === 0) return null;
  const parts = normalized.split("/");
  if (parts.some((segment) => segment === "" || segment === "." || segment === "..")) return null;
  return parts.join("/");
};

const SECRET_FILENAME_RE =
  /^\.env(?:\..+)?$|api[_-]?key|secret|credential|^token\.json$|^id_rsa(?:\.pub)?$|^id_ed25519(?:\.pub)?$|\.(?:pem|key|p12|pfx)$/i;

/**
 * Case-insensitive guard applied across every Memory Vault file operation (`list`, `search`,
 * `read`, `write`, both ends of `move`, and `validate`) so macOS APFS and Windows case folding
 * cannot bypass `.git/` or secret-file exclusions.
 */
export const isForbiddenVaultRelativePath = (relativePath: string): boolean => {
  const parts = relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === ".git" || lower === ".ssh" || lower === "node_modules") return true;
  }
  const base = parts.at(-1);
  return base !== undefined && SECRET_FILENAME_RE.test(base);
};

/**
 * Resolve the nearest existing ancestor of `candidate` within `boundary`, ensuring no existing
 * directory component symlinks outside `boundary` before a create/write operation.
 */
export const resolveNearestExistingAncestor = Effect.fn(
  "j5.pathJail.resolveNearestExistingAncestor",
)(function* <E>(input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly candidate: string;
  readonly boundary: string;
  readonly onOutsideBoundary: () => E;
  readonly onIoError: (cause: unknown) => E;
}): Effect.fn.Return<string, E> {
  let current = input.candidate;
  while (!(yield* input.fileSystem.exists(current).pipe(Effect.mapError(input.onIoError)))) {
    const parent = input.path.dirname(current);
    if (parent === current || !isPathWithin(input.path, input.boundary, parent)) {
      return yield* Effect.fail(input.onOutsideBoundary());
    }
    current = parent;
  }
  const real = yield* input.fileSystem.realPath(current).pipe(Effect.mapError(input.onIoError));
  if (!isPathWithin(input.path, input.boundary, real)) {
    return yield* Effect.fail(input.onOutsideBoundary());
  }
  return real;
});
