import { peerOriginWarning, type PeeringReach } from "@t3tools/client-runtime/j5/peering";
import { T, useGT, useMessages, Var } from "gt-react";

import { Input } from "../../components/ui/input";

/** Where "How does this work?" goes: the explainer for links, sending directly and polling. */
export const EXPLAINER_URL = "https://j5.codes/linking";

export interface StepReport {
  readonly title: string;
  readonly status: "done" | "failed" | "skipped";
  readonly detail: string | null;
  /** The step issues a credential, which a later failed step leaves in place. */
  readonly issuesCredential?: boolean;
}

export function ReachLine({
  from,
  to,
  reach,
}: {
  readonly from: { readonly label: string };
  readonly to: { readonly label: string };
  readonly reach: PeeringReach;
}) {
  const gt = useGT();
  switch (reach.kind) {
    case "reached":
      return (
        <li>
          <span className="text-foreground">
            <T>
              ✓ <Var>{from.label}</Var> reaches <Var>{to.label}</Var>
            </T>
          </span>
          <span className="block text-xs">
            <T>
              at <Var>{reach.origin}</Var>
            </T>
          </span>
        </li>
      );
    case "failed":
      return (
        <li>
          <span className="text-foreground">
            <T>
              ✕ <Var>{from.label}</Var> can't reach <Var>{to.label}</Var>
            </T>
          </span>
          {reach.errors.map((error) => (
            <span key={error} className="block font-mono text-xs">
              {error}
            </span>
          ))}
        </li>
      );
    case "untested":
      return (
        <li>
          <span className="text-foreground">
            <T>
              ? Couldn't test <Var>{from.label}</Var> reaching <Var>{to.label}</Var>
            </T>
          </span>
          <span className="block text-xs">
            {reach.error === null
              ? gt("{server} only knows loopback addresses for itself", { server: to.label })
              : gt("{server} could not list its addresses: {error}", {
                  server: to.label,
                  error: reach.error,
                })}
          </span>
        </li>
      );
  }
}

export function OriginField({
  title,
  value,
  onChange,
  disabled,
  error = null,
}: {
  readonly title: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
  /** Why this field must be filled in before the pair can be linked. */
  readonly error?: string | null;
}) {
  const messages = useMessages();
  const warning = peerOriginWarning(value, messages);
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground">
      {title}
      <Input
        nativeInput
        value={value}
        disabled={disabled}
        aria-invalid={error !== null}
        placeholder="https://host:3773"
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {error !== null ? (
        <span className="text-xs font-normal text-destructive">{error}</span>
      ) : null}
      {warning !== null ? (
        <span className="text-xs font-normal text-warning-foreground">{warning}</span>
      ) : null}
    </label>
  );
}

export function StepList({ steps }: { readonly steps: ReadonlyArray<StepReport> }) {
  const gt = useGT();
  const failedAfterIssuing =
    steps.some((step) => step.status === "failed") &&
    steps.some((step) => step.status === "done" && step.issuesCredential === true);
  return (
    <ol className="space-y-1 text-xs">
      {steps.map((step) => (
        <li key={step.title} className="flex flex-col">
          <span
            className={
              step.status === "failed"
                ? "text-destructive"
                : step.status === "skipped"
                  ? "text-muted-foreground/60"
                  : "text-foreground"
            }
          >
            {step.status === "done"
              ? gt("Done: {step}", { step: step.title })
              : step.status === "failed"
                ? gt("Failed: {step}", { step: step.title })
                : gt("Skipped: {step}", { step: step.title })}
          </span>
          {step.detail !== null ? (
            <span className="text-muted-foreground">{step.detail}</span>
          ) : null}
        </li>
      ))}
      {failedAfterIssuing ? (
        <li className="text-muted-foreground">
          <T>
            Nothing was undone. Messaging the two servers already had, if any, still works.
            Credentials issued in this attempt stay listed under Sharing &amp; access on the server
            that issued them until a later link replaces them, or you revoke them there.
          </T>
        </li>
      ) : null}
    </ol>
  );
}
