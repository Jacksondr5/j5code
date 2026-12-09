// client-runtime j5/personAvatar.ts: the project icon's 500 shades, grey left out, picked by a
// hash of the person id, so two people with one name differ.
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

export function initialsOf(name: string) {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const letters =
    words.length > 1
      ? `${(words[0] ?? "").charAt(0)}${(words.at(-1) ?? "").charAt(0)}`
      : (words[0]?.charAt(0) ?? "?");
  return letters.toUpperCase();
}

export function avatarFor(personId: string, name: string) {
  let hash = 0;
  for (const char of personId) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0;
  return { initials: initialsOf(name), color: PALETTE[Math.abs(hash) % PALETTE.length] };
}

/** The invented people the J5 Connect pieces show, with the ids their avatars are drawn from. */
export const PEOPLE = {
  dana: { id: "human:3f6c1a52-8e0b-4d7a-9c21-5b7e0d4f8a20", name: "Dana Whitfield", email: "dana" },
  marcus: {
    id: "human:a81d47c0-2f9e-4b35-8d6a-0c3e9f1b7208",
    name: "Marcus Bell",
    email: "marcus",
  },
  ines: { id: "human:5e2b9d14-7c80-4f1a-b6e3-92d0a4c15f07", name: "Ines Duarte", email: "ines" },
  priya: {
    id: "human:c47f0e86-1b3d-4a92-8e5c-6d1f2a0b9e0a",
    name: "Priya Natarajan",
    email: "priya",
  },
  sam: { id: "human:0b9a6e23-d4c1-47f8-a05e-3f8c71d2e610", name: "Sam Okafor", email: "sam" },
  leo: { id: "human:7d3e5f90-a62b-4c1e-9f04-b8e21c6a3d07", name: "Leo Park", email: "leo" },
} as const;

export type PersonKey = keyof typeof PEOPLE;

/**
 * The company the J5 Connect pieces invent, on a reserved domain: its server, the J5 Connect it
 * runs, and its own sign-in, which J5 Connect hands people to.
 */
export const SERVER = "work-server";
export const CONNECT_HOST = "j5.lumenworks.example";
export const LOGIN_HOST = "login.lumenworks.example";

export const emailOf = (key: PersonKey) => `${PEOPLE[key].email}@lumenworks.example`;
