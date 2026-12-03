import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BrainIcon } from "lucide-react";

import {
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "../../components/CommandPalette.logic";
import { useIsOwnerSomewhere } from "../sharing/access";

/** Command palette entry to jump directly to Owner Memory Vaults settings. */
export function useMemoryVaultPaletteItems(): ReadonlyArray<CommandPaletteActionItem> {
  const gt = useGT();
  const navigate = useNavigate();
  const isOwner = useIsOwnerSomewhere();
  if (!isOwner) return [];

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
      icon: <BrainIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/settings/memory-vaults" });
      },
    },
  ];
}
