/* oxlint-disable shadcn/no-raw-colors -- the J5 Connect mark keeps its own colours in both themes, like the marks in Icons.tsx */
import { useId } from "react";

import { HighlightArtTile } from "./HighlightArt";

/** J5 Connect: its "Harbour light" mark, 76px square in the middle of the tile. */
export function J5ConnectTile() {
  const uid = useId();
  const id = (name: string) => `j5c-lighthouse-${name}-${uid}`;
  const url = (name: string) => `url(#${id(name)})`;
  return (
    <HighlightArtTile>
      <svg x="37" y="24" width="76" height="76" viewBox="0 0 180 180">
        <defs>
          <linearGradient
            id={id("sea")}
            x1="90"
            y1="0"
            x2="90"
            y2="180"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#102A47" />
            <stop offset="0.7" stopColor="#061220" />
          </linearGradient>
          <radialGradient
            id={id("glow")}
            cx="0"
            cy="0"
            r="1"
            gradientUnits="userSpaceOnUse"
            gradientTransform="translate(90 -11) scale(127 98)"
          >
            <stop stopColor="#3B8FAE" stopOpacity="0.45" />
            <stop offset="1" stopColor="#3B8FAE" stopOpacity="0" />
          </radialGradient>
          <clipPath id={id("tile")}>
            <rect width="180" height="180" rx="42" />
          </clipPath>
          <linearGradient
            id={id("beam")}
            x1="78"
            y1="56"
            x2="180"
            y2="56"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#C9A24D" stopOpacity="0.9" />
            <stop offset="1" stopColor="#C9A24D" stopOpacity="0.18" />
          </linearGradient>
          <clipPath id={id("tower")}>
            <polygon points="48,148 104,148 91,76 61,76" />
          </clipPath>
        </defs>
        <g clipPath={url("tile")}>
          <rect width="180" height="180" fill={url("sea")} />
          <rect width="180" height="180" fill={url("glow")} />
          <g
            transform="scale(1.40625)"
            fill="none"
            stroke="#DFE9EE"
            strokeWidth="0.7"
            opacity="0.35"
          >
            <path d="M-4 106C16 101 28 110 48 104S82 92 102 98s24 4 30 0" />
            <path d="M-4 114C18 109 30 117 50 112S84 102 104 107s22 5 28 2" opacity="0.7" />
            <path d="M-4 122C20 118 32 124 52 120S86 111 106 115s20 6 26 4" opacity="0.5" />
          </g>
        </g>
        <g clipPath={url("tile")}>
          <polygon points="76,57 186,10 186,104" fill={url("beam")} />
        </g>
        <path
          d="M28 163C33 152 42 147 54 147H98C110 147 119 152 124 163Z"
          fill="#CFD9DF"
          stroke="#DFE9EE"
          strokeWidth="3.4"
          strokeLinejoin="round"
        />
        <g clipPath={url("tower")}>
          <rect x="40" y="70" width="36" height="84" fill="#CFD9DF" />
          <rect x="76" y="70" width="36" height="84" fill="#F4EFE4" />
          <rect x="40" y="103" width="72" height="18" fill="#C9A24D" />
        </g>
        <polygon
          points="48,148 104,148 91,76 61,76"
          fill="none"
          stroke="#DFE9EE"
          strokeWidth="3.4"
          strokeLinejoin="round"
        />
        <rect
          x="54"
          y="67"
          width="44"
          height="10"
          rx="2.5"
          fill="#F4EFE4"
          stroke="#DFE9EE"
          strokeWidth="3.4"
          strokeLinejoin="round"
        />
        <rect
          x="64"
          y="46"
          width="24"
          height="21"
          fill="#C9A24D"
          stroke="#DFE9EE"
          strokeWidth="3.4"
          strokeLinejoin="round"
        />
        <polygon
          points="56,46 96,46 76,24"
          fill="#F4EFE4"
          stroke="#DFE9EE"
          strokeWidth="3.4"
          strokeLinejoin="round"
        />
        <rect
          x="0.75"
          y="0.75"
          width="178.5"
          height="178.5"
          rx="41.25"
          fill="none"
          stroke="#DFE9EE"
          strokeOpacity="0.2"
          strokeWidth="1.5"
        />
      </svg>
    </HighlightArtTile>
  );
}
