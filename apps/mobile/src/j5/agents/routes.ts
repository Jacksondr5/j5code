import { createNativeStackScreen } from "@react-navigation/native-stack";

import { AgentCreateScreen } from "./AgentCreateScreen";
import { AgentLibrarySettingsScreen } from "./AgentLibrarySettingsScreen";
import { AgentEditorScreen } from "./AgentEditorScreen";
import { PlaybookEditorScreen } from "../playbooks/PlaybookEditorScreen";
import { AgentFolderPickerScreen, PlaybookFolderPickerScreen } from "./AgentFolderPickerScreen";

/** Agent Setup and the persona forms, beside upstream's settings pages (FORK.md case 103). */
export const j5SettingsRoutes = <Options extends object>(options: Options) => ({
  SettingsAgents: createNativeStackScreen({
    screen: AgentLibrarySettingsScreen,
    linking: "settings/personas",
    options,
  }),
  SettingsPersonaNew: createNativeStackScreen({
    screen: AgentCreateScreen,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- placeholder; the screen's AppBar sets its translated title
    options: { ...options, title: "Create persona" },
  }),
  SettingsPersonaEdit: createNativeStackScreen({
    screen: AgentEditorScreen,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- placeholder; the screen's AppBar sets its translated title
    options: { ...options, title: "Edit persona" },
  }),
  SettingsPersonaFolder: createNativeStackScreen({
    screen: AgentFolderPickerScreen,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- placeholder; the screen's AppBar sets its translated title
    options: { ...options, title: "Choose a library folder" },
  }),
  SettingsPlaybookFolder: createNativeStackScreen({
    screen: PlaybookFolderPickerScreen,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- placeholder; the screen's AppBar sets its translated title
    options: { ...options, title: "Choose a library folder" },
  }),
  SettingsPlaybookEditor: createNativeStackScreen({
    screen: PlaybookEditorScreen,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- placeholder; the screen's AppBar sets its translated title
    options: { ...options, title: "Playbook" },
  }),
});
