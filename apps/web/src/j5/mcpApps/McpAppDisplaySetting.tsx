import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { SettingResetButton, SettingsRow } from "../../components/settings/settingsLayout";
import { useSearchableSetting } from "../../components/settings/settingsSearch";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { setMcpAppDisplay, useMcpAppDisplay } from "./mcpAppDisplay";
import { MCP_APP_DISPLAYS, type McpAppDisplay } from "@t3tools/client-runtime/j5/mcp-app-display";

const LABELS: Record<McpAppDisplay, string> = {
  inline: msg("Inline"),
  collapsed: msg("Collapsed"),
  off: msg("Off"),
};

const isMcpAppDisplay = (value: unknown): value is McpAppDisplay =>
  MCP_APP_DISPLAYS.some((display) => display === value);

export function McpAppDisplaySetting() {
  const gt = useGT();
  const messages = useMessages();
  const searchableSetting = useSearchableSetting();
  const display = useMcpAppDisplay();
  const [error, setError] = useState<string | null>(null);
  const save = (next: McpAppDisplay) => {
    try {
      setMcpAppDisplay(next);
      setError(null);
    } catch {
      setError(gt("Could not save this setting. Allow local storage and try again."));
    }
  };
  return (
    <SettingsRow
      {...searchableSetting("mcp-app-display")}
      description={gt(
        "How apps from MCP tools show in chat. Collapsed shows one line that opens the app. Off shows only the tool call. Saved only on this device.",
      )}
      status={error ? <span role="alert">{error}</span> : undefined}
      resetAction={
        display !== "inline" ? (
          <SettingResetButton
            ariaLabel={gt("Reset MCP apps to default")}
            onClick={() => save("inline")}
          />
        ) : null
      }
      control={
        <Select
          value={display}
          onValueChange={(value) => {
            if (isMcpAppDisplay(value)) save(value);
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt("MCP apps")}>
            <SelectValue>{messages(LABELS[display])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {MCP_APP_DISPLAYS.map((value) => (
              <SelectItem key={value} value={value}>
                {messages(LABELS[value])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
