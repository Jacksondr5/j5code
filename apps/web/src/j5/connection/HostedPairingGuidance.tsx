import { ownerPairingCommand } from "@t3tools/shared/j5/pairingCommand";
import { T, useGT, Var } from "gt-react";

import { CLI_COMMAND } from "../../branding";

export function HostedPairingGuidance() {
  const gt = useGT();
  const command = `${CLI_COMMAND} pair`;
  const personCommand = ownerPairingCommand(command);
  const emailCommand = `${command} --email "<your account email>"`;
  return (
    <div className="mb-3 space-y-2">
      <p>
        {gt(
          "If the first Owner has no name, open the startup URL or desktop app to set your name.",
        )}
      </p>
      <p>
        <T>
          Already named here? Run{" "}
          <span className="inline-block max-w-full whitespace-normal [overflow-wrap:anywhere]">
            <Var>{personCommand}</Var>
          </span>
          , or{" "}
          <span className="inline-block max-w-full whitespace-normal [overflow-wrap:anywhere]">
            <Var>{emailCommand}</Var>
          </span>{" "}
          with a J5 Connect account.
        </T>
      </p>
    </div>
  );
}
