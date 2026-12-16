import { ownerPairingCommand } from "@t3tools/shared/j5/pairingCommand";
import { useGT } from "gt-react-native";

export function PairingScanHint() {
  const gt = useGT();
  return gt("Code from {command} or desktop Connections", {
    command: ownerPairingCommand("j5 pair"),
  });
}
