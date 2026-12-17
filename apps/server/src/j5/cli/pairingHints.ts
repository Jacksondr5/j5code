import { ownerPairingCommand } from "@t3tools/shared/j5/pairingCommand";

export const withFirstOwnerPairingGuidance = (pairCommand: string, runCommand: string) =>
  `First time using J5 Code? Run \`${runCommand}\` on this computer. Open the link it prints and enter your name when prompted, or use the desktop app.\nTo connect another device, use the name you entered. Run \`${ownerPairingCommand(pairCommand)}\` in a terminal on this computer. If you use J5 Connect, run \`${pairCommand} --email "<your account email>"\` with your sign-in email instead.\nOpen the printed Pairing URL on your other device.`;
