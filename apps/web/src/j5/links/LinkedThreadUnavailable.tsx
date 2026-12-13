import { useGT } from "gt-react";
import type { ReactNode } from "react";

export function LinkedThreadUnavailable(props: {
  readonly via: string;
  readonly renderHeader: ((title: string) => ReactNode) | undefined;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-1 flex-col">
      {props.renderHeader?.(gt("Linked thread"))}
      <p className="p-3 text-sm text-muted-foreground" role="status">
        {gt("Only an Owner of {via} can read a thread through its link.", { via: props.via })}
      </p>
    </div>
  );
}
