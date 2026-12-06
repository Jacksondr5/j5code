import { useGT } from "gt-react";
import { AppWindowIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { McpAppTimelineRow } from "../../components/chat/TimelineAssistantRows";
import type { TimelineRow } from "../../components/chat/timelineRowContext";
import { cn } from "../../lib/utils";
import { useMcpAppDisplay } from "./mcpAppDisplay";

type McpAppRow = Extract<TimelineRow, { kind: "mcp-app" }>;

export function J5McpAppRow({ row }: { readonly row: McpAppRow }) {
  return useMcpAppDisplay() === "collapsed" ? (
    <CollapsedMcpApp row={row} />
  ) : (
    <McpAppTimelineRow row={row} />
  );
}

/** J5's notice-line look. The app's frame mounts only while the line is open. */
function CollapsedMcpApp({ row }: { readonly row: McpAppRow }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground" data-j5-mcp-app>
      <button
        type="button"
        aria-expanded={open}
        data-scroll-anchor-ignore
        onClick={() => setOpen((value) => !value)}
        className="flex min-w-0 max-w-[80%] items-center gap-1.5 rounded-sm py-0.5 text-left focus-visible:outline-2 focus-visible:outline-ring"
      >
        <AppWindowIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="shrink-0" data-thread-find-text="true">
          {gt("{server} app", { server: row.mcpApp.server })}
        </span>
        <span className="min-w-0 truncate text-muted-foreground/70">{row.mcpApp.tool}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div className="ms-1.5 min-w-0 border-l border-border ps-3">
          <McpAppTimelineRow row={row} />
        </div>
      ) : null}
    </div>
  );
}
