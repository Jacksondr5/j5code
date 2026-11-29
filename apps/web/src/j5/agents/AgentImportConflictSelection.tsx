import { AGENT_PERSONA_IMPORT_CONFIRMATION_MESSAGE } from "@t3tools/client-runtime/j5/agent-personas";
import type {
  AgentPersonaImportConflict,
  AgentPersonaImportConflictError,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Switch } from "../../components/ui/switch";

export function AgentImportConflictSelection(props: {
  error: AgentPersonaImportConflictError;
  onChange: (selected: ReadonlyArray<AgentPersonaImportConflict>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [selected, setSelected] = useState(props.error.conflicts);
  return (
    <div className="space-y-4">
      <p>{props.error.message}</p>
      <p>{messages(AGENT_PERSONA_IMPORT_CONFIRMATION_MESSAGE)}</p>
      <div className="max-h-64 space-y-2 overflow-y-auto">
        {props.error.conflicts.map((conflict) => {
          const checked = selected.some(({ personaId }) => personaId === conflict.personaId);
          return (
            <label
              key={conflict.personaId}
              className="flex items-center justify-between gap-4 rounded-md border border-border p-3"
            >
              <span className="min-w-0 break-words">
                <span className="block font-medium">{conflict.displayName}</span>
                <span className="block text-xs text-muted-foreground">
                  {conflict.personaId} ·{" "}
                  {checked
                    ? gt("Replace", { $context: "import choice, replaces the existing persona" })
                    : gt("Skip", { $context: "import choice, keeps the existing persona" })}
                </span>
              </span>
              <Switch
                aria-label={gt("Replace {name} ({id})", {
                  name: conflict.displayName,
                  id: conflict.personaId,
                })}
                checked={checked}
                onCheckedChange={(enabled) => {
                  const next = enabled
                    ? [...selected, conflict]
                    : selected.filter(({ personaId }) => personaId !== conflict.personaId);
                  setSelected(next);
                  props.onChange(next);
                }}
              />
            </label>
          );
        })}
      </div>
    </div>
  );
}
