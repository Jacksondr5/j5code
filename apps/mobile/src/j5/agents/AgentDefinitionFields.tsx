import { useAtomValue } from "@effect/atom-react";
import {
  AGENT_PERSONA_POLICY_OPTIONS,
  personaCompactionFields,
  agentPersonaModelChoiceId,
  nextAgentPersonaModelChoice,
  agentPersonaEntryReasoning,
  withAgentPersonaReasoning,
  agentPersonaModelChoices,
  agentPersonaModelGroups,
  agentPersonaPolicyDrivers,
  agentPersonaPolicyNote,
  agentPersonaEntryDriver,
} from "@t3tools/client-runtime/j5/agentPersonas";
import type {
  AgentPersonaProviderOverrides,
  AgentPersonaAccess,
  AgentPersonaModelEntry,
  EnvironmentId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { IconButton } from "../../components/ui/IconButton";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../features/settings/components/SettingsSwitchRow";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";
import { FormTextRow, FormSelectRow } from "./PersonaFormRows";

export interface AgentRoutePolicyValue {
  readonly access: AgentPersonaAccess;
  readonly modelRoute: ReadonlyArray<AgentPersonaModelEntry>;
  readonly providerOverrides?: AgentPersonaProviderOverrides | undefined;
  readonly independentReviewer?: boolean | undefined;
}

/** Access level, ordered model entries and the reviewer flag, shared by the create and edit forms. */
export function AgentRoutePolicyFields(props: {
  environmentId: EnvironmentId;
  value: AgentRoutePolicyValue;
  retainRoute?: ReadonlyArray<AgentPersonaModelEntry>;
  /** A save is in flight: the fields ignore taps but keep their look, as upstream's forms do. */
  busy: boolean;
  onChange: (next: AgentRoutePolicyValue) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { value, busy } = props;
  const providers = useAtomValue(serverEnvironment.providersValueAtom(props.environmentId));
  const choices = agentPersonaModelChoices(
    providers ?? [],
    [...(props.retainRoute ?? []), ...value.modelRoute],
    resolve,
  );
  const modelGroups = agentPersonaModelGroups(choices);
  const catalog = useEnvironmentQuery(
    agentPersonaEnvironment.catalog({ environmentId: props.environmentId, input: {} }),
  );
  const drivers = agentPersonaPolicyDrivers(catalog.data, value.access);
  const policyNote = agentPersonaPolicyNote(
    drivers,
    value.modelRoute,
    value.access,
    providers ?? [],
    resolve,
  );
  const policyLabel = AGENT_PERSONA_POLICY_OPTIONS.find(
    (item) => item.value === value.access,
  )?.label;
  const unenforceable =
    value.access === "read-only"
      ? gt("This provider cannot enforce read-only.", {
          $context: "read-only is the access picker's Read only policy",
        })
      : value.access === "workspace-write"
        ? gt("This provider cannot enforce workspace-write.", {
            $context: "workspace-write is the access picker's Workspace write policy",
          })
        : gt("This provider cannot enforce full-access.", {
            $context: "full-access is the access picker's Full access (unsandboxed) policy",
          });
  const nextChoice = nextAgentPersonaModelChoice(choices, value.modelRoute, drivers);
  return (
    <View
      className="gap-4"
      pointerEvents={busy ? "none" : "auto"}
      accessibilityElementsHidden={busy}
      importantForAccessibility={busy ? "no-hide-descendants" : "auto"}
    >
      <SettingsSection
        title={gt("Access", { $context: "section heading for a persona's access level" })}
        footer={policyNote ?? undefined}
      >
        <FormSelectRow
          label={gt("Access level")}
          value={policyLabel === undefined ? value.access : resolve(policyLabel)}
          actions={AGENT_PERSONA_POLICY_OPTIONS.map((policy) => ({
            id: policy.value,
            title: resolve(policy.label),
            state: policy.value === value.access ? "on" : "off",
          }))}
          onSelect={(id) => {
            const policy = AGENT_PERSONA_POLICY_OPTIONS.find((item) => item.value === id);
            if (policy) props.onChange({ ...value, access: policy.value });
          }}
        />
      </SettingsSection>
      {value.modelRoute.map((target, index) => {
        const number = index + 1;
        const label = gt("Model {number}", { number });
        const effort = agentPersonaEntryReasoning(target);
        const driver = agentPersonaEntryDriver(target, providers ?? []);
        const unsupported = drivers && driver && !drivers.includes(driver);
        const selected = choices.find(({ id }) => id === agentPersonaModelChoiceId(target));
        const updateTarget = (next: AgentPersonaModelEntry) =>
          props.onChange({
            ...value,
            modelRoute: value.modelRoute.map((entry, entryIndex) =>
              entryIndex === index ? next : entry,
            ),
          });
        const moveEntry = (offset: number) => {
          const next = [...value.modelRoute];
          const destination = index + offset;
          if (busy || destination < 0 || destination >= next.length) return;
          [next[index], next[destination]] = [next[destination]!, next[index]!];
          props.onChange({ ...value, modelRoute: next });
        };
        return (
          <SettingsSection
            key={number}
            title={label}
            footer={unsupported ? unenforceable : undefined}
            trailing={
              value.modelRoute.length > 1 ? (
                <ModelEntryButtons
                  number={number}
                  first={index === 0}
                  last={index === value.modelRoute.length - 1}
                  onMove={moveEntry}
                  onRemove={() =>
                    props.onChange({
                      ...value,
                      modelRoute: value.modelRoute.filter((_, i) => i !== index),
                    })
                  }
                />
              ) : undefined
            }
          >
            <FormSelectRow
              label={gt("Model", { $context: "field label for a persona's model" })}
              accessibilityLabel={label}
              value={selected?.label ?? gt("Choose a model")}
              actions={modelGroups.map((harness) => ({
                id: harness.driver,
                title: harness.label,
                // iOS shows each provider as a section, avoiding the submenu transition.
                displayInline: true,
                attributes: { disabled: harness.models.length === 0 },
                subactions: harness.models.map(({ id, modelLabel }) => ({
                  id,
                  title: modelLabel,
                  state: id === agentPersonaModelChoiceId(target) ? "on" : "off",
                })),
              }))}
              onSelect={(id) => {
                if (id === agentPersonaModelChoiceId(target)) return;
                const choice = choices.find((candidate) => candidate.id === id);
                if (!busy && choice?.available)
                  updateTarget(
                    typeof effort === "string" && choice.efforts.includes(effort)
                      ? withAgentPersonaReasoning(choice.target, effort, choice.reasoningOptionId)
                      : choice.target,
                  );
              }}
            />
            <FormSelectRow
              label={gt("Reasoning", {
                $context: "noun, field label for a model's reasoning effort",
              })}
              accessibilityLabel={gt("Model {number} reasoning", { number })}
              value={
                typeof effort === "string"
                  ? effort
                  : gt("Default", { $context: "reasoning effort, the model's default" })
              }
              borderTop
              disabled={!selected?.efforts.length}
              actions={(selected?.efforts ?? []).map((option) => ({
                id: option,
                title: option,
                state: option === effort ? "on" : "off",
              }))}
              onSelect={(id) => {
                if (selected?.efforts.includes(id))
                  updateTarget(withAgentPersonaReasoning(target, id, selected.reasoningOptionId));
              }}
            />
          </SettingsSection>
        );
      })}
      <SettingsSection
        footer={gt("Model availability and access level support are checked for each launch.")}
      >
        <ListActionRow
          icon="plus"
          label={gt("Add model")}
          disabled={!nextChoice}
          onPress={() => {
            if (nextChoice)
              props.onChange({ ...value, modelRoute: [...value.modelRoute, nextChoice.target] });
          }}
        />
      </SettingsSection>
      {personaCompactionFields(providers ?? [], value.providerOverrides, resolve).map((field) => (
        <SettingsSection
          key={field.instanceId}
          title={field.label}
          footer={field.autoCompactWindow === undefined ? undefined : field.hint}
        >
          {field.selects.map((control, index) => (
            <View key={control.label}>
              <FormSelectRow
                label={control.label}
                borderTop={index > 0}
                value={control.selected.title}
                actions={control.options.map((option) => ({
                  ...option,
                  state: option.id === control.selected.id ? "on" : "off",
                }))}
                onSelect={(id) =>
                  props.onChange({ ...value, providerOverrides: control.select(id) })
                }
              />
              {index === 0 && field.autoCompactWindow !== undefined ? (
                <FormTextRow
                  borderTop
                  label={field.windowLabel}
                  keyboardType="number-pad"
                  value={field.autoCompactWindow}
                  placeholder={field.placeholder}
                  onChangeText={(text) =>
                    props.onChange({ ...value, providerOverrides: field.setWindow(text) })
                  }
                />
              ) : null}
            </View>
          ))}
        </SettingsSection>
      ))}
      <SettingsSection>
        <SettingsSwitchRow
          label={gt("Independent reviewer")}
          subtitle={gt(
            "Prefers a model that didn't write the work it reviews. Never blocks a launch.",
          )}
          value={value.independentReviewer === true}
          onValueChange={(independentReviewer) => props.onChange({ ...value, independentReviewer })}
        />
      </SettingsSection>
    </View>
  );
}

/** Move up, Move down and Remove for one model entry, beside its section title. */
function ModelEntryButtons(props: {
  readonly number: number;
  readonly first: boolean;
  readonly last: boolean;
  readonly onMove: (offset: number) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const { number } = props;
  return (
    <View className="flex-row items-center">
      <IconButton
        icon="arrow.up"
        accessibilityLabel={gt("Move Model {number} up", { number })}
        disabled={props.first}
        onPress={() => props.onMove(-1)}
      />
      <IconButton
        icon="arrow.down"
        accessibilityLabel={gt("Move Model {number} down", { number })}
        disabled={props.last}
        onPress={() => props.onMove(1)}
      />
      <IconButton
        icon="trash"
        accessibilityLabel={gt("Remove Model {number}", { number })}
        tintColorClassName="accent-danger-foreground"
        onPress={props.onRemove}
      />
    </View>
  );
}
