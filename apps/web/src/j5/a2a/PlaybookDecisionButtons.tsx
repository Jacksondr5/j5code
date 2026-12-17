import { T } from "gt-react";
import { playbookDecision } from "@t3tools/client-runtime/j5/inbox";
import type { EnvironmentId } from "@t3tools/contracts";
import { useConnectionAccess } from "../sharing/access";
import { Button } from "../../components/ui/button";

export function PlaybookDecisionButtons(props: {
  readonly environmentId: EnvironmentId;
  readonly exchangeId: string;
  readonly reason: string;
  readonly disabled: boolean;
  readonly submit: (answer: string) => void;
}) {
  const access = useConnectionAccess(props.environmentId);
  const decision = playbookDecision(props.exchangeId, access, props.reason);
  if (decision === null) return null;
  if (decision === "owner-only")
    return (
      <span className="text-xs text-muted-foreground">
        <T>An environment Owner can answer this request.</T>
      </span>
    );
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={props.disabled}
        onClick={() => props.submit(decision.decline)}
      >
        <T>Decline</T>
      </Button>
      <Button
        type="button"
        size="sm"
        disabled={props.disabled}
        onClick={() => props.submit(decision.approve)}
      >
        <T>Approve</T>
      </Button>
    </>
  );
}
