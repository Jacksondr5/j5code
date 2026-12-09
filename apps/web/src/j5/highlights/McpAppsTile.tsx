import { Device, HighlightArtTile } from "./HighlightArt";

/**
 * MCP apps: a thread showing an app the three ways it can appear. In full (a board),
 * as one line with a chevron to open it, or not at all (an empty slot). The top-right corner stays
 * clear for the dismiss button.
 */
export function McpAppsTile() {
  return (
    <HighlightArtTile>
      <Device x={6} y={26} width={140} height={92} />
      {/* the thread */}
      <path d="M20 32v80" stroke="var(--hl-line)" strokeWidth="1.2" />
      <circle cx="20" cy="42" r="2.6" fill="var(--hl-dim)" />
      <circle cx="20" cy="85" r="2.6" fill="var(--hl-dim)" />
      <circle cx="20" cy="105" r="2.6" fill="var(--hl-dim)" fillOpacity="0.45" />

      {/* in full: the app's card, a small board */}
      <rect
        x="30"
        y="34"
        width="110"
        height="40"
        rx="6"
        fill="var(--hl-hull)"
        stroke="var(--hl-ink)"
        strokeWidth="1.4"
      />
      <rect x="36" y="39" width="8" height="8" rx="2" fill="var(--hl-brass)" />
      <path
        d="M49 43h38"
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
        y="78"
        width="110"
        height="14"
        rx="4"
        fill="var(--hl-hull)"
        stroke="var(--hl-ink)"
        strokeWidth="1.4"
      />
      <rect x="35" y="82" width="6" height="6" rx="1.5" fill="var(--hl-brass)" />
      <path
        d="M46 85h46"
        stroke="var(--hl-porthole)"
        strokeOpacity="0.5"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M130 82l3 3-3 3"
        stroke="var(--hl-porthole)"
        strokeWidth="1.4"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* not at all */}
      <rect
        x="30"
        y="98"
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
        y="51"
        width="30"
        height="19"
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
          y={53.5 + i * 7.5}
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
