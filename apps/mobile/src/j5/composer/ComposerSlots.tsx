import type { EnvironmentId, OrchestrationV2AgentPersonaAssignment } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { View } from "react-native";

import { ComposerPopoverAnchor } from "../../features/threads/ComposerPopoverAnchor";
import { AgentPersonaAssignmentControls } from "../agents/AgentPersonaAssignmentControls";

/**
 * The composer's model-control box. A persona thread shows its persona in place of upstream's model
 * control; a draft shows its saved agent in its own row under the checkout row (DraftAgentRow).
 */
export function J5ModelControlSlot(props: {
  readonly className: string;
  readonly assignment: OrchestrationV2AgentPersonaAssignment | undefined;
  readonly isDraft: boolean | undefined;
  readonly environmentId: EnvironmentId;
  readonly compact: boolean;
  readonly onPressModel: () => void;
  readonly children: ReactNode;
}) {
  return (
    <View className={props.className}>
      {!props.assignment ? (
        props.children
      ) : props.isDraft ? null : (
        <AgentPersonaAssignmentControls
          assignment={props.assignment}
          environmentId={props.environmentId}
          compact={props.compact}
          onPressModel={props.onPressModel}
        />
      )}
    </View>
  );
}

/** Upstream's menu anchor, below the draft controls, so the menu covers them instead of opening above. */
export function J5ComposerPopoverAnchor(props: { readonly children: ReactNode }) {
  return (
    <View className="relative">
      <ComposerPopoverAnchor>{props.children}</ComposerPopoverAnchor>
    </View>
  );
}
