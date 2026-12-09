import { Boat, Device, HighlightArtTile, Message, Route, Water } from "./HighlightArt";

/**
 * Crew members across machines: the Captain and one member on this machine, one member on a
 * linked machine, an ask arching over the network to it and a reply coming back.
 */
export function AcrossMachinesTile() {
  return (
    <HighlightArtTile>
      <Device x={4} y={12} width={86} height={102} />
      <Device x={98} y={12} width={48} height={102} />
      {/* the network between them */}
      <path
        d="M94 18v90"
        stroke="var(--hl-dim)"
        strokeOpacity="0.45"
        strokeWidth="1.2"
        strokeDasharray="1.5 4"
        strokeLinecap="round"
      />
      <Water x0={8} x1={88} y={94} />
      <Water x0={8} x1={88} y={104} faint />
      <Water x0={102} x1={142} y={94} />
      <Water x0={102} x1={142} y={104} faint />
      <Route d="M34 46 Q 78 2 122 58" />
      <Route d="M122 58 Q 80 34 34 46" />
      <Boat x={8} y={55} scale={0.8} pennant="brass" captain />
      <Boat x={56} y={70} scale={0.5} pennant="reply" />
      <Boat x={103} y={65} scale={0.6} pennant="receive" />
      <Message x={86.8} y={29.2} kind="ask" />
      <Message x={70.2} y={42.2} kind="reply" />
    </HighlightArtTile>
  );
}
