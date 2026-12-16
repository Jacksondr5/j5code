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
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { Input } from "../../components/ui/input";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";

export interface AgentRoutePolicyValue {
  readonly access: AgentPersonaAccess;
  readonly modelRoute: ReadonlyArray<AgentPersonaModelEntry>;
  readonly providerOverrides?: AgentPersonaProviderOverrides | undefined;
  readonly independentReviewer?: boolean | undefined;
}

/** Access level, ordered model entries and the reviewer flag, shared by the create and edit dialogs. */
export function AgentRoutePolicyFields(props: {
  environmentId: EnvironmentId;
  value: AgentRoutePolicyValue;
  retainRoute?: ReadonlyArray<AgentPersonaModelEntry>;
  disabled: boolean;
  onChange: (next: AgentRoutePolicyValue) => void;
}) {
  const { value, disabled } = props;
  const gt = useGT();
  const messages = useMessages();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(props.environmentId));
  const choices = agentPersonaModelChoices(
    providers ?? [],
    [...(props.retainRoute ?? []), ...value.modelRoute],
    messages,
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
    messages,
  );
  const accessLabel = AGENT_PERSONA_POLICY_OPTIONS.find(
    (item) => item.value === value.access,
  )?.label;
  return (
    <>
      <div className="grid gap-1.5 text-sm">
        <span>
          <T>Access level</T>
        </span>
        <Select
          value={value.access}
          disabled={disabled}
          onValueChange={(next) => {
            const policy = AGENT_PERSONA_POLICY_OPTIONS.find((item) => item.value === next);
            if (policy) props.onChange({ ...value, access: policy.value });
          }}
        >
          <SelectTrigger aria-label={gt("Access level")}>
            <SelectValue>
              {accessLabel === undefined ? undefined : messages(accessLabel)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {AGENT_PERSONA_POLICY_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {messages(option.label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {policyNote === null ? null : (
          <span className="text-xs text-muted-foreground">{policyNote}</span>
        )}
      </div>
      {value.modelRoute.map((target, index) => {
        const number = index + 1;
        const label = gt("Model {number}", {
          number,
          $context: "a persona's numbered model entry",
        });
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
          if (disabled || destination < 0 || destination >= next.length) return;
          [next[index], next[destination]] = [next[destination]!, next[index]!];
          props.onChange({ ...value, modelRoute: next });
        };
        return (
          <div key={label} className="grid gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{label}</span>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={disabled || index === 0}
                  aria-label={gt("Move Model {number} up", { number })}
                  onClick={() => moveEntry(-1)}
                >
                  <T context="button, moves a model entry up the list">Up</T>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={disabled || index === value.modelRoute.length - 1}
                  aria-label={gt("Move Model {number} down", { number })}
                  onClick={() => moveEntry(1)}
                >
                  <T context="button, moves a model entry down the list">Down</T>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={disabled || value.modelRoute.length === 1}
                  aria-label={gt("Remove Model {number}", { number })}
                  onClick={() =>
                    props.onChange({
                      ...value,
                      modelRoute: value.modelRoute.filter((_, i) => i !== index),
                    })
                  }
                >
                  <T context="verb, removes a model entry">Remove</T>
                </Button>
              </div>
            </div>
            {unsupported ? (
              <span className="text-xs text-muted-foreground">
                {value.access === "read-only" ? (
                  <T context="read-only is the access picker's Read only policy">
                    This provider cannot enforce read-only.
                  </T>
                ) : value.access === "workspace-write" ? (
                  <T context="workspace-write is the access picker's Workspace write policy">
                    This provider cannot enforce workspace-write.
                  </T>
                ) : (
                  <T context="full-access is the access picker's Full access (unsandboxed) policy">
                    This provider cannot enforce full-access.
                  </T>
                )}
              </span>
            ) : null}
            <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2">
              <Menu>
                <MenuTrigger
                  disabled={disabled}
                  aria-label={label}
                  render={
                    <Button type="button" variant="outline" className="w-full justify-between" />
                  }
                >
                  <span className="truncate">{selected?.label}</span>
                  <ChevronDownIcon className="size-4 shrink-0" />
                </MenuTrigger>
                <MenuPopup align="start">
                  {modelGroups.length === 0 ? (
                    <MenuItem disabled>
                      <T>No signed-in providers available</T>
                    </MenuItem>
                  ) : null}
                  {modelGroups.map((harness) => (
                    <MenuSub key={harness.driver}>
                      <MenuSubTrigger disabled={harness.models.length === 0}>
                        {harness.label}
                      </MenuSubTrigger>
                      <MenuSubPopup>
                        <MenuRadioGroup
                          value={agentPersonaModelChoiceId(target)}
                          onValueChange={(next) => {
                            if (next === agentPersonaModelChoiceId(target)) return;
                            const choice = harness.models.find(({ id }) => id === next);
                            if (choice?.available)
                              updateTarget(
                                typeof effort === "string" && choice.efforts.includes(effort)
                                  ? withAgentPersonaReasoning(
                                      choice.target,
                                      effort,
                                      choice.reasoningOptionId,
                                    )
                                  : choice.target,
                              );
                          }}
                        >
                          {harness.models.map(({ id, modelLabel }) => (
                            <MenuRadioItem
                              key={id}
                              value={id}
                              // Base UI radio items stay open by default; a model pick is a one-shot choice.
                              closeOnClick
                            >
                              {modelLabel}
                            </MenuRadioItem>
                          ))}
                        </MenuRadioGroup>
                      </MenuSubPopup>
                    </MenuSub>
                  ))}
                </MenuPopup>
              </Menu>
              <Select
                value={typeof effort === "string" ? effort : null}
                disabled={disabled || !selected?.efforts.length}
                onValueChange={(next) => {
                  if (next && selected?.efforts.includes(next))
                    updateTarget(
                      withAgentPersonaReasoning(target, next, selected.reasoningOptionId),
                    );
                }}
              >
                <SelectTrigger
                  className="min-w-0 w-full"
                  aria-label={gt("Model {number} reasoning", { number })}
                >
                  <SelectValue>
                    {effort ?? gt("Default", { $context: "reasoning effort, the model's default" })}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {selected?.efforts.map((effort) => (
                    <SelectItem key={effort} value={effort}>
                      {effort}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
        );
      })}
      <Button
        type="button"
        variant="outline"
        disabled={disabled || !nextAgentPersonaModelChoice(choices, value.modelRoute, drivers)}
        onClick={() => {
          const choice = nextAgentPersonaModelChoice(choices, value.modelRoute, drivers);
          if (choice)
            props.onChange({ ...value, modelRoute: [...value.modelRoute, choice.target] });
        }}
      >
        <T>Add model</T>
      </Button>
      <p className="text-xs text-muted-foreground">
        <T>Model availability and access level support are checked for each launch.</T>
      </p>
      {personaCompactionFields(providers ?? [], value.providerOverrides, messages).map((field) => (
        <fieldset key={field.instanceId} className="grid gap-3 rounded-lg border p-3 text-sm">
          <legend className="px-1 font-medium">{field.label}</legend>
          {field.selects.map((control, index) => (
            <div key={control.label} className="grid gap-1.5">
              <span>{control.label}</span>
              <Select
                value={control.selected.id}
                disabled={disabled}
                onValueChange={(id) => {
                  if (id) props.onChange({ ...value, providerOverrides: control.select(id) });
                }}
              >
                <SelectTrigger className="min-w-0 w-full" aria-label={control.label}>
                  <SelectValue>{control.selected.title}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {control.options.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              {index === 0 && field.autoCompactWindow !== undefined ? (
                <>
                  <Input
                    aria-label={field.windowLabel}
                    inputMode="numeric"
                    disabled={disabled}
                    value={field.autoCompactWindow}
                    aria-invalid={field.invalid}
                    placeholder={field.placeholder}
                    onChange={(event) =>
                      props.onChange({
                        ...value,
                        providerOverrides: field.setWindow(event.target.value),
                      })
                    }
                  />
                  <span
                    className={
                      field.invalid
                        ? "text-xs text-destructive-foreground"
                        : "text-xs text-muted-foreground"
                    }
                  >
                    {field.hint}
                  </span>
                </>
              ) : null}
            </div>
          ))}
        </fieldset>
      ))}
      <label className="flex items-start justify-between gap-3 text-sm">
        <span className="grid gap-0.5">
          <span>
            <T>Independent reviewer</T>
          </span>
          <span className="text-xs text-muted-foreground">
            <T>Prefers a model that didn't write the work it reviews. Never blocks a launch.</T>
          </span>
        </span>
        <Switch
          checked={value.independentReviewer === true}
          disabled={disabled}
          onCheckedChange={(independentReviewer) =>
            props.onChange({ ...value, independentReviewer })
          }
        />
      </label>
    </>
  );
}
