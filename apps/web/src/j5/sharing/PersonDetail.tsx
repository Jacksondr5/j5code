import type { ReactNode } from "react";

/**
 * One labelled part of an expanded People row: Access, Sign-in or Devices. The label sits beside
 * its lines when the row (an `@container/person`) is wide, and above them when it is narrow.
 */
export function PersonDetail({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid gap-x-3 @min-[30rem]/person:grid-cols-[4rem_minmax(0,1fr)]">
      <h4 className="text-2xs font-medium [overflow-wrap:anywhere] text-muted-foreground @min-[30rem]/person:pt-2">
        {label}
      </h4>
      <div className="flex min-w-0 flex-col">{children}</div>
    </div>
  );
}
