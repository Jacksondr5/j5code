import { Boat, Device, HighlightArtTile, Message, Route, Water } from "./HighlightArt";

/**
 * Crew members across machines: the Captain and one member on this machine, one member on a
 * linked machine, an ask arching over the network to it and a reply coming back. The top-right
 * corner stays clear for the dismiss button.
 */
export function AcrossMachinesTile() {
  return (
    <HighlightArtTile>
      <Device x={4} y={36} width={86} height={82} />
      <Device x={98} y={36} width={48} height={82} />
      {/* the network between them */}
      <path
        d="M94 42v70"
        stroke="var(--hl-dim)"
        strokeOpacity="0.45"
        strokeWidth="1.2"
        strokeDasharray="1.5 4"
        strokeLinecap="round"
      />
      <Water x0={8} x1={88} y={98} />
      <Water x0={8} x1={88} y={108} faint />
      <Water x0={102} x1={142} y={98} />
      <Water x0={102} x1={142} y={108} faint />
      <Route d="M34 50 Q 78 20 122 62" />
      <Route d="M122 62 Q 80 38 34 50" />
      <Boat x={8} y={59} scale={0.8} pennant="brass" captain />
      <Boat x={56} y={74} scale={0.5} pennant="reply" />
      <Boat x={103} y={69} scale={0.6} pennant="receive" />
      <Message x={95.6} y={43.3} kind="ask" />
      <Message x={70.2} y={46.2} kind="reply" />
    </HighlightArtTile>
  );
}
