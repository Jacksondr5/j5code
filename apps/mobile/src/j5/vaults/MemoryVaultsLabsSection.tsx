import { AuthSettingsWriteScope, isManagedSettingPath } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../features/settings/components/SettingsSwitchRow";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

/** Per-machine Labs toggle for J5 Memory Vaults on mobile. */
export function MemoryVaultsLabsSection() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const connected = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" && environment.serverConfig !== null,
  );
  const writable = useEnvironmentsWithScope(connected, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "memoryVaultsEnabled beta update",
    reportFailure: true,
  });
  if (connected.length === 0) return null;

  return (
    <View className="gap-3">
      <SettingsSection title={gt("Beta: {feature}", { feature: gt("Memory Vaults") })}>
        {connected.map((environment) => {
          const policy = environment.serverConfig?.managedPolicy;
          const managed = isManagedSettingPath(policy, "memoryVaultsEnabled");
          return (
            <SettingsSwitchRow
              key={environment.environmentId}
              icon="text.book.closed"
              label={environment.label}
              {...(managed
                ? {
                    subtitle: gt("Managed by {organization}.", {
                      organization: policy?.organization,
                    }),
                  }
                : {})}
              value={environment.serverConfig?.settings.memoryVaultsEnabled === true}
              disabled={managed || !writable.has(environment.environmentId)}
              onValueChange={(value) =>
                void updateSettings({
                  environmentId: environment.environmentId,
                  input: { patch: { memoryVaultsEnabled: value } },
                })
              }
            />
          );
        })}
      </SettingsSection>
      <Text className="px-2 text-sm text-foreground-muted">
        {gt(
          "Give agents durable, server-local Markdown memory vaults with search, validation, and per-thread access controls. While off, vault tools and controls stay hidden; saved vaults remain untouched on disk.",
        )}
      </Text>
    </View>
  );
}
