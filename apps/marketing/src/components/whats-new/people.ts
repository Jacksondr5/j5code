// client-runtime j5/personAvatar.ts: Tailwind's 500 shades, grey left out, picked by a name hash.
const PALETTE = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#eab308",
  "#84cc16",
  "#22c55e",
  "#10b981",
  "#14b8a6",
  "#06b6d4",
  "#0ea5e9",
  "#3b82f6",
  "#6366f1",
  "#8b5cf6",
  "#a855f7",
  "#d946ef",
  "#ec4899",
  "#f43f5e",
];

export function avatarFor(name: string) {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const initials =
    words.length === 0
      ? "?"
      : words.length === 1
        ? (words[0] ?? "?").charAt(0)
        : `${(words[0] ?? "").charAt(0)}${(words.at(-1) ?? "").charAt(0)}`;
  let hash = 0;
  for (const char of name.trim().toLowerCase()) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0;
  return { initials: initials.toUpperCase(), color: PALETTE[Math.abs(hash) % PALETTE.length] };
}

/**
 * The company the J5 Connect pieces invent, on a reserved domain: its server, the J5 Connect it
 * runs, and its own sign-in, which J5 Connect hands people to.
 */
export const SERVER = "work-server";
export const CONNECT_HOST = "connect.lumenworks.example";
export const LOGIN_HOST = "login.lumenworks.example";

/** A hostname that may break only after its dots, for running text and buttons. Hosts are ours. */
export const hostWithBreaks = (host: string) => host.replaceAll(".", ".<wbr>");
