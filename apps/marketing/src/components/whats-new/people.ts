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

/** The company the J5 Connect pieces invent, and the address its J5 Connect answers at. */
export const CONNECT_HOST = "connect.lumenworks.dev";
export const SERVER = "work-server";
