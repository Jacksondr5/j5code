import type { EnvironmentId } from "@t3tools/contracts";
import { isPersonName } from "@t3tools/contracts/j5";
import { msg, T, useGT, Var } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { m } from "../../i18n/messages";
import { useEnvironment } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { refreshSharing, refusalMessage, sharingManage } from "./sharingManage";
import { NAME_NOT_USABLE, nameIsInUse } from "@t3tools/client-runtime/j5/sharing";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

/**
 * "What should people and agents on <server> call you?", asked of the first owner before a device
 * of theirs uses the server (People and access AC6). There is no way to put it off: the first
 * owner already holds the server, so naming themselves is the way on.
 */
export function NameDialog({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const serverName = useEnvironment(environmentId)?.label ?? null;
  const setFirstOwnerName = useAtomCommand(sharingManage.setFirstOwnerName, {
    reportFailure: false,
  });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const typed = name.trim();
    if (!isPersonName(typed)) {
      setError(m(NAME_NOT_USABLE));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await setFirstOwnerName({ environmentId, input: { name: typed } });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(
        nameIsInUse(squashAtomCommandFailure(result))
          ? serverName === null
            ? m(msg("Someone on this server already has that name."))
            : m(msg("Someone on {server} already has that name.", { server: serverName }))
          : refusalMessage(result),
      );
      return;
    }
    // The first owner's own access is read again, which closes this dialog.
    refreshSharing(environmentId);
  };

  return (
    <Dialog open>
      <DialogPopup className="max-w-md" showCloseButton={false}>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {serverName === null ? (
                <T>What should people and agents on this server call you?</T>
              ) : (
                <T>
                  What should people and agents on <Var>{serverName}</Var> call you?
                </T>
              )}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Input
              aria-label={gt("Your name")}
              placeholder={gt("Your name")}
              autoFocus
              value={name}
              disabled={busy}
              maxLength={80}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
            />
            {error === null ? null : <p className="text-xs text-destructive">{error}</p>}
          </DialogPanel>
          <DialogFooter variant="bare">
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {busy ? gt("Saving…") : gt("Continue")}
              {busy ? null : <ArrowRightIcon className="size-3.5" />}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
