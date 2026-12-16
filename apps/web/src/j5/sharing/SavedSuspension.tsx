import { useAtomValue } from "@effect/atom-react";
import type {
  ConnectionCatalogEntry,
  ConnectionDiagnosis,
} from "@t3tools/client-runtime/connection";
import { readSavedSuspension } from "@t3tools/client-runtime/j5/sessionRenewal";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react";

import { Button } from "../../components/ui/button";
import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { describeServer } from "./describeServer";
import { openServerSignIn } from "./SignInToAddServer";
import { useSuspensionNotice } from "./SuspendedNotice";

const savedSuspension = Atom.family((entry: ConnectionCatalogEntry) =>
  connectionAtomRuntime.atom((get) => {
    const state = get(environmentCatalog.stateAtom(entry.target.environmentId));
    if (
      !entry.enabled ||
      !AsyncResult.isSuccess(state) ||
      state.value.phase !== "blocked" ||
      state.value.lastFailure?.reason !== "authentication"
    )
      return Effect.succeed(null);
    return readSavedSuspension(entry).pipe(
      Effect.flatMap((answer) =>
        answer?.kind === "suspended"
          ? Effect.promise(async () => ({
              ...answer,
              described: await describeServer(answer.httpBaseUrl),
            }))
          : Effect.succeed(null),
      ),
    );
  }),
);

export function useSavedSuspension(
  entry: ConnectionCatalogEntry,
  diagnosis: ConnectionDiagnosis | null,
) {
  const gt = useGT();
  const result = useAtomValue(savedSuspension(entry));
  const suspended =
    diagnosis && AsyncResult.isSuccess(result) && !result.waiting ? result.value : null;
  const notice = useSuspensionNotice(suspended, suspended?.described?.registered ?? true);
  if (!suspended || !notice) return { fallback: diagnosis, notice: null, title: null };
  return {
    fallback: null,
    title: notice.title,
    notice: (
      <div className="mt-1 grid justify-items-start gap-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        <p className="text-destructive">{notice.title}</p>
        <p>{notice.why}</p>
        <p>{notice.next}</p>
        {notice.canSignIn ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void openServerSignIn(suspended.httpBaseUrl, suspended.described, gt)}
          >
            {notice.signInAgain}
          </Button>
        ) : null}
      </div>
    ),
  };
}
