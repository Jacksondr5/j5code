/* oxlint-disable shadcn/no-raw-colors -- flags keep their own colours in both themes, like the marks in Icons.tsx */
import { useId, type ReactNode } from "react";

import { HighlightArtTile } from "./HighlightArt";

const W = 20;
const H = 13;

type FlagCode = "de" | "es" | "fr" | "ru" | "en" | "ja" | "sv" | "pt";

function Stripes({ colours }: { colours: ReadonlyArray<string> }) {
  const h = H / colours.length;
  return colours.map((fill, i) => (
    <rect key={fill} y={i * h} width={W} height={h + 0.01} fill={fill} />
  ));
}

/** Simplified flags, in their own colours whatever the theme (Windows has no flag emoji). */
const FLAGS: Record<FlagCode, ReactNode> = {
  de: <Stripes colours={["#000", "#dd0000", "#ffce00"]} />,
  es: (
    <>
      <rect width={W} height={H} fill="#c60b1e" />
      <rect y={H / 4} width={W} height={H / 2} fill="#ffc400" />
    </>
  ),
  fr: (
    <>
      <rect width={W / 3} height={H} fill="#0055a4" />
      <rect x={W / 3} width={W / 3} height={H} fill="#fff" />
      <rect x={(2 * W) / 3} width={W / 3} height={H} fill="#ef4135" />
    </>
  ),
  ru: <Stripes colours={["#fff", "#0039a6", "#d52b1e"]} />,
  en: (
    <>
      {Array.from({ length: 7 }, (_, i) => (
        <rect
          key={i}
          y={(i * H) / 7}
          width={W}
          height={H / 7 + 0.01}
          fill={i % 2 === 0 ? "#b22234" : "#fff"}
        />
      ))}
      <rect width="8.5" height={(H * 4) / 7} fill="#3c3b6e" />
    </>
  ),
  ja: (
    <>
      <rect width={W} height={H} fill="#fff" />
      <circle cx={W / 2} cy={H / 2} r="3.6" fill="#bc002d" />
    </>
  ),
  sv: (
    <>
      <rect width={W} height={H} fill="#006aa7" />
      <rect x="6" width="2.4" height={H} fill="#fecc00" />
      <rect y="5.3" width={W} height="2.4" fill="#fecc00" />
    </>
  ),
  pt: (
    <>
      <rect width={W} height={H} fill="#009c3b" />
      <polygon points="10,1.5 18,6.5 10,11.5 2,6.5" fill="#ffdf00" />
      <circle cx="10" cy="6.5" r="2.9" fill="#002776" />
    </>
  ),
};

function Flag({
  code,
  x,
  y,
  scale,
  tilt,
}: {
  code: FlagCode;
  x: number;
  y: number;
  scale: number;
  tilt: number;
}) {
  const clipId = useId();
  return (
    <g
      transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale}) translate(${-W / 2} ${-H / 2})`}
    >
      <clipPath id={clipId}>
        <rect width={W} height={H} rx="1.2" />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>{FLAGS[code]}</g>
      <rect
        width={W}
        height={H}
        rx="1.2"
        fill="none"
        stroke="var(--hl-ink)"
        strokeOpacity="0.45"
        strokeWidth="0.6"
      />
    </g>
  );
}

/**
 * J5 in every language: a loose spread of flags, the most used languages largest. The top-right
 * corner stays clear for the dismiss button.
 */
export function LanguagesTile() {
  return (
    <HighlightArtTile>
      <Flag code="de" x={46} y={34} scale={1.55} tilt={-6} />
      <Flag code="es" x={100} y={38} scale={1.5} tilt={5} />
      <Flag code="en" x={36} y={68} scale={1.2} tilt={4} />
      <Flag code="fr" x={74} y={66} scale={1.55} tilt={-3} />
      <Flag code="ru" x={122} y={62} scale={1.5} tilt={7} />
      <Flag code="pt" x={42} y={102} scale={1.15} tilt={3} />
      <Flag code="ja" x={80} y={100} scale={1.2} tilt={-5} />
      <Flag code="sv" x={120} y={98} scale={1.15} tilt={-4} />
    </HighlightArtTile>
  );
}
