import { AuthMcpClientAccess } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";

import { accessConfig } from "../../components/auth/ConnectAgentSurface";
import { m, type MessageResolver } from "../../i18n/messages";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import type { ToolsLevel } from "./linkPairs";

const LEVELS: ReadonlyArray<ToolsLevel> = ["off", ...AuthMcpClientAccess.literals];

export const toolsLevelLabel = (level: ToolsLevel, resolve: MessageResolver = m) =>
  level === "off"
    ? resolve(
        msg("Off", { $context: "tools level: one server's agents can't use tools on the other" }),
      )
    : resolve(accessConfig[level].label);

/** Which side, if any, is every server ticked in the link dialog rather than one named server. */
type TickedSide = "holder" | "target" | "none";

const describe = (
  level: ToolsLevel,
  holder: string,
  other: string,
  ticked: TickedSide,
  resolve: MessageResolver,
) =>
  level === "off"
    ? resolve(
        msg(
          "{ticked, select, holder {Messages only. Each ticked server''s agents can't use tools on {other}.} target {Messages only. {holder}''s agents can't use tools on each ticked server.} other {Messages only. {holder}''s agents can't use tools on {other}.}}",
          { ticked, holder, other },
        ),
      )
    : level === "full-access"
      ? resolve(
          msg(
            "{ticked, select, target {{description} Also needed to act on each ticked server''s own threads.} other {{description} Also needed to act on {other}''s own threads.}}",
            { ticked, description: resolve(accessConfig[level].description), other },
          ),
        )
      : resolve(accessConfig[level].description);

/** What one server's agents may do on the other: Off, then upstream's access levels. */
export function ToolsLevelPicker({
  value,
  holder,
  other,
  ticked = "none",
  disabled = false,
  onlyOff = false,
  withoutOff = false,
  unknown = false,
  onChange,
}: {
  /** This client could not read the level, so the picker says so and cannot be used. */
  readonly unknown?: boolean;
  readonly value: ToolsLevel;
  /** The server whose agents the level is for, and the server they would act on. */
  readonly holder: string;
  readonly other: string;
  /** That side is every ticked server, named in the picker's own words; its name is ignored. */
  readonly ticked?: TickedSide;
  readonly disabled?: boolean;
  /** Raising a level needs something this client cannot do; turning it off does not. */
  readonly onlyOff?: boolean;
  /** The level is being asked for, so Off is not one of the answers. */
  readonly withoutOff?: boolean;
  readonly onChange: (level: ToolsLevel) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <Select
      value={value}
      disabled={disabled || unknown}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChange(next as ToolsLevel);
      }}
    >
      <SelectTrigger
        size="xs"
        className="w-40"
        aria-label={gt(
          "{ticked, select, holder {Each ticked server''s agents on {other}} target {{holder}''s agents on each ticked server} other {{holder}''s agents on {other}}}",
          { ticked, holder, other },
        )}
      >
        <SelectValue>
          {unknown
            ? gt("Unknown", { $context: "tools level this client could not read" })
            : toolsLevelLabel(value, messages)}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {LEVELS.filter((level) => !withoutOff || level !== "off").map((level) => (
          <SelectItem
            key={level}
            value={level}
            disabled={onlyOff && level !== "off" && level !== value}
            hideIndicator
          >
            <span className="grid max-w-72 min-w-0 gap-0.5 py-0.5">
              <span className="font-medium text-foreground">
                {toolsLevelLabel(level, messages)}
              </span>
              <span className="text-xs leading-4 text-muted-foreground">
                {describe(level, holder, other, ticked, messages)}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
