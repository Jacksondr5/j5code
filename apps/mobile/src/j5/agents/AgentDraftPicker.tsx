import { agentPersonaMentionItems } from "@t3tools/client-runtime/j5/agent-mentions";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { Menu } from "../../components/ui/Menu";
import { useEnvironmentQuery } from "../../state/query";
import { selectDraftAgent } from "./agentDraftState";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";

/** "Start as persona" for a new-task draft; lists launchable personas only. */
export function AgentDraftPicker(props: {
  readonly environmentId: EnvironmentId;
  readonly draftKey: string;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const catalog = useEnvironmentQuery(
    agentPersonaEnvironment.catalog({ environmentId: props.environmentId, input: {} }),
  );
  const agents = agentPersonaMentionItems(catalog.data ?? null, "");
  if (agents.length === 0) return null;
  return (
    <View pointerEvents={props.disabled ? "none" : "auto"}>
      <Menu
        actions={agents.map((agent) => ({
          id: `agent:${agent.personaId}`,
          title: agent.label,
          subtitle: agent.description,
          attributes: { disabled: props.disabled === true },
        }))}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event.startsWith("agent:"))
            selectDraftAgent(props.draftKey, nativeEvent.event.slice("agent:".length));
        }}
      >
        {/* The row clips this 44-tall control to 36, so the menu anchors to the visible part. */}
        <View className="h-[36px] justify-center overflow-hidden">
          <ComposerInlineControl
            accessibilityLabel={gt("Start this task as a persona")}
            disabled={props.disabled}
            icon="person.crop.circle"
            label={gt("Persona", { $context: "noun, composer control that picks a persona" })}
            showChevron={false}
          />
        </View>
      </Menu>
    </View>
  );
}
