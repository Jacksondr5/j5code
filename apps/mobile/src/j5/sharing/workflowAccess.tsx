import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import type { ComponentType } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { EmptyState } from "../../components/ui/EmptyState";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { workflowEnvironmentIdsAtom } from "./guestAccess";

export function useWorkflowEnvironments() {
  const { environments, isReady } = useEnvironments();
  const wide = useAtomValue(workflowEnvironmentIdsAtom);
  const readable = useEnvironmentsWithScope(environments, AuthOrchestrationReadScope);
  return {
    isReady,
    environments: environments.filter(
      ({ environmentId, connection, serverConfig }) =>
        connection.phase === "connected" &&
        serverConfig?.settings.workflowsEnabled === true &&
        wide.has(environmentId) &&
        readable.has(environmentId),
    ),
  };
}

export function workflowRoute<Params extends { readonly environmentId: string }>(
  Screen: ComponentType<StaticScreenProps<Params>>,
) {
  return function WorkflowRoute(props: StaticScreenProps<Params>) {
    const { environments } = useWorkflowEnvironments();
    const navigation = useNavigation();
    const gt = useGT();
    const target = props.route.params.environmentId;
    if (environments.some(({ environmentId }) => environmentId === target)) {
      return <Screen {...props} />;
    }
    return (
      <View className="flex-1 bg-screen">
        <AppBar title={gt("Workflows")} onBack={() => navigation.goBack()} />
        <EmptyState
          variant="plain"
          title={gt("Workflows unavailable")}
          detail={gt("You need Collaborator or Owner access on a server with Workflows enabled.")}
        />
      </View>
    );
  };
}
