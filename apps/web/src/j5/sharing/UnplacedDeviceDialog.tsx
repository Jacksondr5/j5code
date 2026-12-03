import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { useEnvironment } from "../../state/environments";

/**
 * Shown for a server that does not know whose this device is (People and access AC5): only a
 * device paired before every link was someone's. It reaches nothing there until it is paired
 * again; "Not now" puts this off until the page next loads.
 */
export function UnplacedDeviceDialog({
  environmentId,
  onPutOff,
}: {
  readonly environmentId: EnvironmentId;
  readonly onPutOff: () => void;
}) {
  const gt = useGT();
  const serverName = useEnvironment(environmentId)?.label ?? null;
  return (
    <Dialog open>
      <DialogPopup className="max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            <T>Pair this device again</T>
          </DialogTitle>
          <DialogDescription>
            {serverName === null ? (
              <T>
                This server doesn't know whose device this is, so it shows nothing here. Open a new
                pairing link on it, made on the server's own machine or in an Owner's Connections
                settings.
              </T>
            ) : (
              <T>
                <Var>{serverName}</Var> doesn't know whose device this is, so it shows nothing here.
                Open a new pairing link on it, made on the server's own machine or in an Owner's
                Connections settings.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={onPutOff}>
            {gt("Not now")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
