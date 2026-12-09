import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { setMcpAppDisplay, useMcpAppDisplay } from "./mcpAppDisplay";
import { MCP_APP_DISPLAYS, type McpAppDisplay } from "@t3tools/client-runtime/j5/mcp-app-display";

const LABELS: Record<McpAppDisplay, string> = {
  inline: msg("Inline"),
  collapsed: msg("Collapsed"),
  off: msg("Off"),
};

export function McpAppsAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const selected = useMcpAppDisplay();
  const [error, setError] = useState<string | null>(null);

  return (
    <View className="gap-3">
      <SettingsSection title={gt("MCP apps")}>
        {MCP_APP_DISPLAYS.map((value, index) => (
          <ListChoiceRow
            key={value}
            label={m(LABELS[value])}
            selected={selected === value}
            separated={index > 0}
            onPress={() => {
              try {
                setMcpAppDisplay(value);
                setError(null);
              } catch {
                setError(gt("Could not save this setting."));
              }
            }}
          />
        ))}
      </SettingsSection>
      {error ? (
        <Text accessibilityRole="alert" className="px-2 text-sm text-danger-foreground">
          {error}
        </Text>
      ) : null}
      <Text className="px-2 text-sm text-foreground-muted">
        {gt(
          "How apps from MCP tools show in chat. Collapsed shows one line that opens the app. Off shows only the tool call. Saved only on this device.",
        )}
      </Text>
    </View>
  );
}
