import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import type { ComponentType } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { EmptyState } from "../../components/ui/EmptyState";
import { useEnvironments } from "../../state/environments";
import { useWorkflowsWithheldEnvironmentIds } from "./guestAccess";

/**
 * Upstream's environments, without the servers known to keep their workflows from this person:
 * a server gives them to those who write to all of it (FORK.md case 69). A server that does not
 * say what the connection is, or has not yet, stays listed, as does a session that is no person's.
 */
export function useWorkflowEnvironments(): ReturnType<typeof useEnvironments> {
  const all = useEnvironments();
  const withheld = useWorkflowsWithheldEnvironmentIds();
  return {
    ...all,
    environments: all.environments.filter(({ environmentId }) => !withheld.has(environmentId)),
  };
}

/** A workflow page reached by a link: on a server that refuses this person its workflows, it says so. */
export function workflowRoute<Params extends { readonly environmentId: string }>(
  Screen: ComponentType<StaticScreenProps<Params>>,
): ComponentType<StaticScreenProps<Params>> {
  function WorkflowRoute(props: StaticScreenProps<Params>) {
    const { environments } = useEnvironments();
    const withheld = useWorkflowsWithheldEnvironmentIds();
    const navigation = useNavigation();
    const gt = useGT();
    const environmentId = props.route.params.environmentId as EnvironmentId;
    if (!withheld.has(environmentId)) return <Screen {...props} />;
    const server =
      environments.find((environment) => environment.environmentId === environmentId)?.label ??
      gt("this server");
    return (
      <View className="flex-1 bg-screen">
        <AppBar
          title={gt("Workflows")}
          onBack={() => {
            if (navigation.canGoBack()) navigation.goBack();
          }}
        />
        <EmptyState
          variant="plain"
          title={gt("You can't open workflows on {server}", { server })}
          detail={gt(
            "Workflows are for Owners and Collaborators of the whole server. Ask an Owner of {server}.",
            { server },
          )}
        />
      </View>
    );
  }
  return WorkflowRoute;
}
