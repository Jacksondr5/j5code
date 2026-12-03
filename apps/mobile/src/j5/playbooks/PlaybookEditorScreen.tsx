import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { useAtomCommand } from "../../state/use-atom-command";
import { FormTextRow } from "../agents/PersonaFormRows";
import {
  SettingsFormScreen,
  useSettingsFormExit,
  useSettingsFormParams,
} from "../agents/SettingsFormScreen";
import { j5Environment } from "../state";

/** Import a playbook from YAML, copy one under a new name, or rename one. */
export function PlaybookEditorScreen() {
  const gt = useGT();
  const props = useSettingsFormParams<"SettingsPlaybookEditor">();
  const { mode } = props;
  const title = {
    import: gt("Import playbook"),
    copy: gt("Copy playbook"),
    rename: gt("Rename playbook"),
  }[mode.kind];
  const action = {
    import: gt("Import", { $context: "verb, button that imports the playbook YAML" }),
    copy: gt("Copy", { $context: "verb, button that copies the playbook" }),
    rename: gt("Save", { $context: "verb, button that saves the renamed playbook" }),
  }[mode.kind];
  const scope = props.projectId === undefined ? {} : { projectId: props.projectId };
  const initialText = mode.kind === "rename" ? mode.title : mode.kind === "copy" ? mode.name : "";
  const [text, setText] = useState(initialText);
  const [yaml, setYaml] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exit = useSettingsFormExit({
    hasChanges: text !== initialText || yaml !== "",
    saving,
  });
  const destination = mode.kind === "copy" ? mode.destination : props.environmentId;
  const overridesFolder =
    mode.kind === "copy" &&
    mode.source.kind === "folder" &&
    destination === props.environmentId &&
    text.trim() === mode.name;
  const canSave = useAtomValue(j5Environment.savePlaybook.permissionAtom(destination));
  const save = useAtomCommand(j5Environment.savePlaybook, { reportFailure: false });
  const rename = useAtomCommand(j5Environment.renamePlaybook, { reportFailure: false });
  const exportDefinition = useAtomCommand(j5Environment.exportPlaybook, { reportFailure: false });
  const ready = canSave && text.trim() !== "" && (mode.kind !== "import" || yaml.trim() !== "");
  async function submit() {
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const failure = await (async () => {
      if (mode.kind === "rename") {
        const result = await rename({
          environmentId: props.environmentId,
          input: { ...scope, name: mode.name, source: mode.source, title: text.trim() },
        });
        return result._tag === "Failure" ? squashAtomCommandFailure(result) : null;
      }
      let definition = yaml;
      if (mode.kind === "copy") {
        const exported = await exportDefinition({
          environmentId: props.environmentId,
          input: { ...scope, name: mode.name, source: mode.source },
        });
        if (exported._tag === "Failure") return squashAtomCommandFailure(exported);
        definition = exported.value.yaml;
      }
      const result = await save({
        environmentId: destination,
        input: {
          name: text.trim(),
          yaml: definition,
          ...(overridesFolder ? { overrideFolder: true } : {}),
        },
      });
      return result._tag === "Failure" ? squashAtomCommandFailure(result) : null;
    })();
    setSaving(false);
    if (failure !== null) {
      setError(failure instanceof Error ? failure.message : gt("Playbook action failed."));
      exit.saveFailed();
      return;
    }
    exit.leaveAfterSave();
  }
  return (
    <SettingsFormScreen title={title} guardBack={exit.guardBack}>
      {mode.kind === "rename" ? null : (
        <Text className="px-2 text-sm text-foreground-muted">
          <T>Available in every project on the environment.</T>
        </Text>
      )}
      {overridesFolder && (
        <Text className="px-2 text-sm text-foreground-muted">
          <T>
            The library copy hides later updates from the team folder. Removing the library copy
            restores the team version.
          </T>
        </Text>
      )}
      <SettingsSection>
        <FormTextRow
          label={
            mode.kind === "rename"
              ? gt("Title", { $context: "field label for a playbook's title" })
              : gt("Name", { $context: "noun, field label for a playbook's name" })
          }
          placeholder={
            mode.kind === "rename"
              ? gt("Title", { $context: "placeholder for a playbook's title" })
              : "release-review"
          }
          autoCapitalize="none"
          value={text}
          disabled={saving}
          onChangeText={setText}
        />
        {mode.kind === "import" ? (
          <FormTextRow
            label="YAML"
            borderTop
            multiline
            tall
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={gt("Paste YAML")}
            value={yaml}
            disabled={saving}
            onChangeText={setYaml}
          />
        ) : null}
      </SettingsSection>
      {error ? (
        <Text accessibilityRole="alert" className="px-2 text-sm text-danger-foreground">
          {error}
        </Text>
      ) : null}
      <Button
        label={action}
        tone="primary"
        fullWidth
        loading={saving}
        disabled={!ready}
        onPress={() => void submit()}
      />
    </SettingsFormScreen>
  );
}
