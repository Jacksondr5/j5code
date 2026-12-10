import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { ScopedSwitch } from "../../components/settings/ScopedSwitch";
import { SettingsRow } from "../../components/settings/settingsLayout";
import { useSearchableSetting } from "../../components/settings/settingsSearch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../../components/settings/useScopedSettings";

/** J5 Labs toggle for Memory Vaults, off by default per server. */
export function MemoryVaultsLabsRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("memory-vaults-beta")}
      settingKeys={["memoryVaultsEnabled"]}
      description={
        <T>
          Give agents durable, server-local Markdown memory vaults with per-thread access. Manage
          them in{" "}
          <Link to="/settings/memory-vaults" className="underline underline-offset-2">
            Memory Vaults
          </Link>
          . Turning it off hides tools and leaves files on disk.
        </T>
      }
      control={
        <ScopedSwitch
          settingKeys={["memoryVaultsEnabled"]}
          checked={settings.memoryVaultsEnabled}
          onCheckedChange={(checked) => updateSettings({ memoryVaultsEnabled: Boolean(checked) })}
          aria-label={gt("Memory Vaults")}
        />
      }
    />
  );
}
