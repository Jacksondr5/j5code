import { Device, HighlightArtTile } from "./HighlightArt";

/**
 * MCP apps: a thread with an app shown the three ways an Owner can choose. In full (a board),
 * as one line with a chevron to open it, or not at all (an empty slot).
 */
export function McpAppsTile() {
  return (
    <HighlightArtTile>
      <Device x={6} y={10} width={140} height={104} />
      {/* the thread */}
      <path d="M20 20v88" stroke="var(--hl-line)" strokeWidth="1.2" />
      <circle cx="20" cy="28" r="2.6" fill="var(--hl-dim)" />
      <circle cx="20" cy="77" r="2.6" fill="var(--hl-dim)" />
      <circle cx="20" cy="99" r="2.6" fill="var(--hl-dim)" fillOpacity="0.45" />

      {/* in full: the app's card, a small board */}
      <rect
        x="30"
        y="18"
        width="110"
        height="46"
        rx="6"
        fill="var(--hl-hull)"
        stroke="var(--hl-ink)"
        strokeWidth="1.4"
      />
      <rect x="36" y="24" width="8" height="8" rx="2" fill="var(--hl-brass)" />
      <path
        d="M49 28h38"
        stroke="var(--hl-porthole)"
        strokeOpacity="0.5"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <BoardColumn x={36} kind="receive" cards={2} />
      <BoardColumn x={70} kind="ask" cards={1} />
      <BoardColumn x={104} kind="reply" cards={2} />

      {/* as one line */}
      <rect
        x="30"
        y="70"
        width="110"
        height="14"
        rx="4"
        fill="var(--hl-hull)"
        stroke="var(--hl-ink)"
        strokeWidth="1.4"
      />
      <rect x="35" y="74" width="6" height="6" rx="1.5" fill="var(--hl-brass)" />
      <path
        d="M46 77h46"
        stroke="var(--hl-porthole)"
        strokeOpacity="0.5"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M130 74l3 3-3 3"
        stroke="var(--hl-porthole)"
        strokeWidth="1.4"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* not at all */}
      <rect
        x="30"
        y="92"
        width="110"
        height="14"
        rx="4"
        fill="none"
        stroke="var(--hl-dim)"
        strokeOpacity="0.6"
        strokeWidth="1.2"
        strokeDasharray="3 4"
      />
    </HighlightArtTile>
  );
}

function BoardColumn({
  x,
  kind,
  cards,
}: {
  x: number;
  kind: "receive" | "ask" | "reply";
  cards: 1 | 2;
}) {
  const colour = `var(--hl-${kind})`;
  return (
    <g>
      <rect
        x={x}
        y="37"
        width="30"
        height="21"
        rx="3"
        fill={colour}
        fillOpacity="0.16"
        stroke={colour}
        strokeOpacity="0.55"
      />
      {Array.from({ length: cards }, (_, i) => (
        <rect
          key={i}
          x={x + 3}
          y={40 + i * 8}
          width="24"
          height="6"
          rx="1.5"
          fill="var(--hl-hull)"
          stroke={colour}
          strokeOpacity="0.5"
          strokeWidth="0.8"
        />
      ))}
    </g>
  );
}
