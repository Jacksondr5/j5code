import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AgentPersonaCatalogRow } from "@t3tools/client-runtime/j5/agent-personas";
import type { AgentPersonaModelEntry, EnvironmentId } from "@t3tools/contracts";
import { T, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { cn } from "../../lib/cn";
import { useAtomCommand } from "../../state/use-atom-command";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";
import { personaDetailRows } from "./personaDetails";

export interface PersonaSheetActionRow {
  readonly key: string;
  readonly label: string;
  readonly tone?: "danger";
  readonly disabled: boolean;
  readonly onPress: () => void;
}

/**
 * Everything about one persona and what can be done with it, opened by a tap on its row.
 * Actions are plain rows, not a Menu: Android's Menu can't draw over a Modal. Each closes the
 * sheet first; on iOS it waits for the dismissal, so a share sheet or modal it opens can present.
 */
export function PersonaSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string | null;
  readonly persona: AgentPersonaCatalogRow;
  readonly usageLine: string | null;
  readonly actions: ReadonlyArray<PersonaSheetActionRow>;
  readonly onClose: () => void;
}) {
  const resolve = useMessages();
  const [models, setModels] = useState<
    | { readonly status: "loading" }
    | { readonly status: "failed" }
    | {
        readonly status: "loaded";
        readonly route: ReadonlyArray<AgentPersonaModelEntry>;
      }
  >({ status: "loading" });
  const read = useAtomCommand(agentPersonaEnvironment.readAgentPersona, { reportFailure: false });
  const personaId = props.persona.personaId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the persona's models once when the sheet opens; the read is a command, not an atom.
  useEffect(() => {
    let cancelled = false;
    void read({ environmentId: props.environmentId, input: { personaId } })
      .then((result) => {
        if (cancelled) return;
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        setModels({
          status: "loaded",
          route: result.value.definition.models ?? result.value.definition.modelRoute,
        });
      })
      .catch(() => {
        if (!cancelled) setModels({ status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [props.environmentId, personaId, read]);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const leaveThen = (run: () => void) => {
    if (Platform.OS !== "ios") {
      props.onClose();
      run();
      return;
    }
    setLeaving(() => run);
  };
  const providers = useAtomValue(serverEnvironment.providersValueAtom(props.environmentId));
  const rows = personaDetailRows(
    props.persona,
    models,
    props.usageLine,
    providers ?? [],
    props.environmentLabel,
    resolve,
  );
  return (
    <Modal
      visible={leaving === null}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
      onDismiss={() => {
        if (leaving === null) return;
        props.onClose();
        leaving();
      }}
    >
      {/* SafeAreaView takes no className, so the theme surface and flex go on a View. */}
      <View className="flex-1 bg-sheet">
        <SafeAreaView style={{ flex: 1 }}>
          <View className="flex-row items-center justify-between gap-3 px-5 py-3">
            <Text className="min-w-0 shrink text-xl font-t3-semibold" numberOfLines={1}>
              {props.persona.displayName}
            </Text>
            <Pressable accessibilityRole="button" onPress={props.onClose} className="px-3 py-2">
              <Text>
                <T>Done</T>
              </Text>
            </Pressable>
          </View>
          <ScrollView contentContainerClassName="gap-5 px-5 pb-6">
            <SettingsSection>
              {rows.map((row, index) => (
                <View
                  key={`${row.label}:${row.value}`}
                  className={cn(index > 0 && "border-t border-border-subtle")}
                >
                  <ListRowLayout
                    label={row.label}
                    description={row.value}
                    {...(row.tone === undefined ? {} : { tone: row.tone })}
                  />
                </View>
              ))}
            </SettingsSection>
            {props.actions.length === 0 ? null : (
              <SettingsSection>
                {props.actions.map((action, index) => (
                  <View
                    key={action.key}
                    className={cn(index > 0 && "border-t border-border-subtle")}
                  >
                    <ListActionRow
                      label={action.label}
                      disabled={action.disabled}
                      onPress={() => leaveThen(action.onPress)}
                      {...(action.tone === undefined ? {} : { tone: action.tone })}
                    />
                  </View>
                ))}
              </SettingsSection>
            )}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
