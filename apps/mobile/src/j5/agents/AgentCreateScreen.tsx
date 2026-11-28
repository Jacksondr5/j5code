import { useAtomValue } from "@effect/atom-react";
import {
  agentPersonaIdError,
  agentPersonaIdFromName,
  agentPersonaPolicyDrivers,
  defaultAgentPersonaModelRoute,
} from "@t3tools/client-runtime/j5/agent-personas";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AgentPersonaAccess, AgentPersonaModelEntry } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentRoutePolicyFields } from "./AgentDefinitionFields";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";
import {
  SettingsFormScreen,
  useSettingsFormExit,
  useSettingsFormParams,
} from "./SettingsFormScreen";

type PersonaDraft = {
  displayName: string;
  id: string;
  idEdited: boolean;
  description: string;
  instructions: string;
  access: AgentPersonaAccess;
  modelRoute: ReadonlyArray<AgentPersonaModelEntry> | null;
  independentReviewer: boolean;
};

/** Author a personal agent; it is stored as an imported definition of this environment. */
export function AgentCreateScreen() {
  const gt = useGT();
  const resolve = useMessages();
  const props = useSettingsFormParams<"SettingsPersonaNew">();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(props.environmentId));
  const catalog = useEnvironmentQuery(
    agentPersonaEnvironment.catalog({ environmentId: props.environmentId, input: {} }),
  );
  // New personas start on read-only, so prefer a provider that sandboxes it.
  const defaultRoute = defaultAgentPersonaModelRoute(
    providers ?? [],
    agentPersonaPolicyDrivers(catalog.data, "read-only"),
  );
  const [startingDraft] = useState<PersonaDraft>(
    props.initial
      ? { ...props.initial, idEdited: true }
      : {
          displayName: "",
          id: "",
          idEdited: false,
          description: "",
          instructions: "",
          access: "read-only",
          modelRoute: null,
          independentReviewer: false,
        },
  );
  const [draft, setDraft] = useState(startingDraft);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exit = useSettingsFormExit({
    hasChanges: JSON.stringify(draft) !== JSON.stringify(startingDraft),
    saving,
  });
  const modelRoute = draft.modelRoute ?? defaultRoute;
  const idError = agentPersonaIdError(draft.id, resolve);
  const create = useAtomCommand(agentPersonaEnvironment.createAgentPersona, {
    reportFailure: false,
  });
  // The page may outlive the grant it was opened with, so its action follows the live answer.
  const canCreate = useAtomValue(
    agentPersonaEnvironment.createAgentPersona.permissionAtom(props.environmentId),
  );
  const ready =
    !saving &&
    canCreate &&
    idError === null &&
    draft.displayName.trim() !== "" &&
    draft.description.trim() !== "" &&
    draft.instructions.trim() !== "" &&
    modelRoute !== null;
  async function submit() {
    if (!ready || modelRoute === null) return;
    setSaving(true);
    setError(null);
    const result = await create({
      environmentId: props.environmentId,
      input: {
        id: draft.id,
        displayName: draft.displayName.trim(),
        description: draft.description.trim(),
        instructions: draft.instructions,
        access: draft.access,
        modelRoute,
        independentReviewer: draft.independentReviewer,
      },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    catalog.refresh();
    exit.leaveAfterSave();
  }
  return (
    <SettingsFormScreen title={props.initial ? gt("Duplicate persona") : gt("Create persona")}>
      <Text className="text-sm text-foreground-muted">
        <T>
          A personal persona for this environment. It joins the library like an import, so you can
          edit, switch off, or remove it later.
        </T>
      </Text>
      <View className="gap-2">
        <Text>
          <T context="noun, field label for the persona's display name">Name</T>
        </Text>
        <TextInput
          accessibilityLabel={gt("Name", {
            $context: "noun, field label for the persona's display name",
          })}
          value={draft.displayName}
          editable={!saving}
          onChangeText={(displayName) =>
            setDraft({
              ...draft,
              displayName,
              id: draft.idEdited ? draft.id : agentPersonaIdFromName(displayName),
            })
          }
        />
      </View>
      <View className="gap-2">
        <Text>
          <T context="field label for the persona's stable identifier">ID</T>
        </Text>
        <TextInput
          accessibilityLabel={gt("ID", {
            $context: "field label for the persona's stable identifier",
          })}
          autoCapitalize="none"
          autoCorrect={false}
          value={draft.id}
          editable={!saving}
          onChangeText={(id) => setDraft({ ...draft, id: id.trim(), idEdited: true })}
        />
        <Text className="text-xs text-foreground-muted">
          {draft.id !== "" && idError !== null
            ? idError
            : gt(
                "Stable identifier used in {mention} mentions. Lowercase letters, digits, hyphens.",
                {
                  mention: "@persona:",
                },
              )}
        </Text>
      </View>
      <View className="gap-2">
        <Text>
          <T>Description</T>
        </Text>
        <TextInput
          accessibilityLabel={gt("Description")}
          multiline
          placeholder={gt("One sentence on what this persona is for.")}
          value={draft.description}
          editable={!saving}
          onChangeText={(description) => setDraft({ ...draft, description })}
        />
      </View>
      <View className="gap-2">
        <Text>
          <T>Instructions</T>
        </Text>
        <TextInput
          accessibilityLabel={gt("Instructions")}
          multiline
          autoCapitalize="sentences"
          autoCorrect={false}
          style={{ minHeight: 160 }}
          placeholder={gt("# Who this persona is", {
            $context: "placeholder, a Markdown heading that starts a persona's instructions",
          })}
          value={draft.instructions}
          editable={!saving}
          onChangeText={(instructions) => setDraft({ ...draft, instructions })}
        />
        <Text className="text-xs text-foreground-muted">
          <T>
            Markdown. Instructions describe behavior; the access level below is what is enforced.
          </T>
        </Text>
      </View>
      {modelRoute === null ? (
        <Text className="text-sm text-foreground-muted">
          {gt(
            "Sign in to {codex} or {claude} on this environment to choose the persona's models.",
            {
              codex: "Codex",
              claude: "Claude",
            },
          )}
        </Text>
      ) : (
        <AgentRoutePolicyFields
          environmentId={props.environmentId}
          value={{
            access: draft.access,
            modelRoute,
            independentReviewer: draft.independentReviewer,
          }}
          disabled={saving}
          onChange={(next) =>
            setDraft({ ...draft, ...next, independentReviewer: next.independentReviewer === true })
          }
        />
      )}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
          {error}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !ready }}
        disabled={!ready}
        className="items-center rounded-xl bg-primary px-4 py-3 disabled:opacity-40"
        onPress={() => void submit()}
      >
        <Text className="font-t3-semibold text-primary-foreground">
          {saving ? gt("Creating…") : gt("Create persona")}
        </Text>
      </Pressable>
    </SettingsFormScreen>
  );
}
