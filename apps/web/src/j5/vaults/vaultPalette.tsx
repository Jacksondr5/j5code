import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BookMarkedIcon } from "lucide-react";

import {
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "../../components/CommandPalette.logic";
import { useEnvironments } from "../../state/environments";
import { useOwnedEnvironmentIds } from "../sharing/access";

/** Command palette entry to jump directly to Owner Memory Vaults settings once enabled in Labs. */
export function useMemoryVaultPaletteItems(): ReadonlyArray<CommandPaletteActionItem> {
  const gt = useGT();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const owned = useOwnedEnvironmentIds();
  const enabledSomewhere = environments.some(
    (environment) =>
      environment.serverConfig?.settings.memoryVaultsEnabled === true &&
      owned instanceof Set &&
      owned.has(environment.environmentId),
  );
  if (!enabledSomewhere) return [];

  return [
    {
      kind: "action",
      value: "action:j5-open-memory-vaults",
      searchTerms: [
        "memory",
        "vault",
        "vaults",
        "para",
        "obsidian",
        "markdown",
        "import",
        "doctor",
      ],
      title: gt("Memory Vaults"),
      description: gt("Create, import, and configure durable Markdown Memory Vaults"),
      icon: <BookMarkedIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/settings/memory-vaults" });
      },
    },
  ];
}
