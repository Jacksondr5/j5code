import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

/**
 * Every place an upstream-owned mobile file reaches J5 code (FORK.md "Mobile
 * seams"). An upstream advance that rewrites one of these files can drop the
 * J5 call without a type error; this test fails instead and names the FORK
 * record to re-apply. Add a row whenever a new mobile seam lands.
 */
interface Seam {
  /** Upstream file, relative to `apps/mobile/src`. */
  readonly file: string;
  /** The fork case that owns the edit. */
  readonly record: string;
  /** J5 module the file must import from. */
  readonly from: string;
  /** Code that must remain in the file: the actual call, render or registration. */
  readonly reaches: ReadonlyArray<string>;
}

const SEAMS: ReadonlyArray<Seam> = [
  {
    file: "features/threads/use-composer-command-menu.ts",
    record: "agent-mention-trigger: persona picker; case 49: composer playbook picker",
    from: "../../j5/composer/composerCommandMenu",
    reaches: [
      "items.unshift(...j5BuiltInSlashCommands(query, input.atMessageStart, resolve));",
      'let replacement = j5ComposerItemReplacement(draftMessage, trigger, item) ?? "";',
      "const j5Menu = useJ5ComposerCommandMenu({",
      "if (j5Menu.items) return j5Menu.items;",
      "...j5Menu.mentionItems,",
      "pathSearch.isPending || j5Menu.isLoading",
      ": j5Menu.error,",
    ],
  },
  {
    file: "features/threads/ComposerCommandPopover.tsx",
    record: "agent-mention-trigger: persona picker",
    from: "@t3tools/client-runtime/j5/agentMentions",
    reaches: ["ReturnType<typeof agentPersonaMentionItems>"],
  },
  {
    file: "features/threads/NewTaskDraftScreen.tsx",
    record: "draft-as-agent: entry point; case 45",
    from: "../../j5/agents/useDraftAgentAssignment",
    reaches: [
      "useDraftAgentAssignment(",
      "withDraftAgentAssignment(draftShell, draftAgent.assignment)",
      "<DraftAgentRow",
      "clearDraftAgent(draftKey)",
      "expandPlaybookPrompt(draft.text.trim())",
    ],
  },
  {
    file: "features/threads/NewTaskDraftScreen.tsx",
    record: "draft-as-agent: persona assignment (a draft's route drives the composer)",
    from: "@t3tools/client-runtime/j5/agentPersonas",
    reaches: [
      "composerModelSelectionForThread(draftAgent.assignment, draftModelSelection)",
      "composerModelSelectionForThread(draftAgent.assignment, flow.selectedModel)",
    ],
  },
  {
    file: "features/threads/new-task-flow-provider.tsx",
    record: "draft-as-agent: entry point; case 45",
    from: "../../j5/agents/agentDraftState",
    reaches: ["readDraftAgentPersonaId(", "expandPlaybookPrompt(draft.text.trim())"],
  },
  {
    file: "state/threadOutboxDelivery.ts",
    record: "draft-as-agent: entry point",
    from: "../j5/agents/agentDraftState",
    reaches: [
      "selectDraftAgent(draftKey, queuedMessage.creation.agentPersonaId ?? null)",
      "const checksDraftModel = creation.agentPersonaId === undefined;",
    ],
  },
  {
    file: "features/threads/ThreadRouteScreen.tsx",
    record: "case 69: a guest's level on the thread",
    from: "../../j5/sharing/guestAccess",
    reaches: ["useCanOperateThread("],
  },
  {
    file: "state/use-thread-composer-state.ts",
    record: "case 45: playbook text expansion",
    from: "@t3tools/client-runtime/j5/playbooks",
    reaches: ["expandPlaybookPrompt(draft.text.trim())"],
  },
  {
    file: "features/threads/ThreadComposer.tsx",
    record: "persona-composer-controls; case 49",
    from: "../../j5/composer/ComposerSlots",
    reaches: [
      "<J5ModelControlSlot",
      "assignment={props.selectedThread.agentPersonaAssignment}",
      "<J5ComposerPopoverAnchor>",
      "projectId: props.selectedThread.projectId",
      'composerMenu.trigger.kind === "slash-playbook"',
    ],
  },
  {
    file: "features/threads/ThreadFeed.tsx",
    record: "case 97: Timeline delegate",
    from: "../../j5/a2a/timeline",
    reaches: [
      "resolveJ5FeedMessage(message, props.j5Timeline)",
      "renderJ5TimelineNotice({",
      "timeline: props.j5Timeline,",
      "prompt={presentation.prompt}",
      "J5_PROMPT_ICONS[props.prompt.kind]",
      "<J5MessageAuthorLine",
      "<J5OpenSenderThread",
      'from "../../j5/a2a/timelineState"',
      "useJ5Timeline(",
      "resolveJ5FeedMessage(entry.message, j5Timeline)",
      "j5FoldHeader(",
    ],
  },
  {
    file: "features/threads/ThreadFeed.tsx",
    record: "case 104: a Crew notice with nothing for the person takes no row",
    from: "@t3tools/client-runtime/j5/crewNotices",
    reaches: ["const presentedFeed = withoutHiddenCrewNotices(derivedFeed,"],
  },
  {
    file: "lib/filePreview.test.ts",
    record: "case 97: Timeline delegate",
    from: "",
    reaches: ['vi.mock("../j5/a2a/timelineState"', 'vi.mock("../j5/sharing/sharedConversation"'],
  },
  {
    file: "lib/filePreview.test.ts",
    record: "feedback-request-writers: the feed's feedback card reads J5's access atoms",
    from: "",
    reaches: ['vi.mock("../j5/sharing/guestAccess"'],
  },
  {
    file: "features/threads/ThreadQueueControl.tsx",
    record: "case 97: queued delivery sender and letter",
    from: "../../j5/a2a/queuedDelivery",
    reaches: [
      "useJ5QueuedDeliveries(",
      "j5Queued.preview(message) ??",
      "j5Queued.sender(message) ??",
    ],
  },
  {
    file: "features/threads/ThreadQueueControl.tsx",
    record: "case 99: shared conversation queue rows",
    from: "../../j5/sharing/sharedConversation",
    reaches: ["const queuedRuns = useSharedQueuedRuns("],
  },
  {
    file: "features/threads/ThreadRouteScreen.tsx",
    record: "case 99: shared conversation authors",
    from: "../../j5/sharing/sharedConversation",
    reaches: ["useSharedConversationFeed(", "selectedThreadFeed={selectedThreadFeed}"],
  },
  {
    file: "features/threads/thread-work-log.tsx",
    record: "case 99: answered by",
    from: "../../j5/sharing/sharedConversation",
    reaches: [
      "<PromptAnsweredBy",
      "fitText={answeredByFollowsLabel(row.projectedItem.item, answered)}",
      "alone={historyHasQuestion && expanded}",
      "answered={answered}",
      "historyHasQuestion && expanded ? null : displayText",
    ],
  },
  {
    file: "features/threads/thread-search-match.tsx",
    record: "case 99: search authors",
    from: "@t3tools/client-runtime/j5/sharedConversation",
    reaches: ["threadSearchMatchLabel(props.match, resolve)"],
  },
  {
    file: "features/threads/thread-list-v2-items.tsx",
    record: "agent-identity-rows: agent identity",
    from: "../../j5/agents/AgentIdentityChip",
    reaches: [
      "<AgentIdentityChip assignment={thread.agentPersonaAssignment} inset={titleTextInset} />",
    ],
  },
  {
    file: "features/threads/ThreadAgentsSheet.tsx",
    record: "case 115: spawned agents in the Agents sheet",
    from: "../../j5/crew/J5ThreadAgents",
    reaches: ["<J5ThreadAgents", "subagents.length === 0 && !hasJ5Agents"],
  },
  {
    file: "features/threads/ThreadDetailScreen.tsx",
    record: "case 115: the Agents pill counts spawned agents",
    from: "../../j5/crew/J5ThreadAgents",
    reaches: ["useJ5AgentsPillSegment("],
  },
  {
    file: "features/threads/useThreadListV2.ts",
    record: "case 115: agent-spawned threads leave the top level",
    from: "../../j5/crew/spawnedChildren",
    reaches: ["const threads = useCrewListedThreads(input.threads);"],
  },
  {
    file: "features/home/HomeScreen.tsx",
    record: "case 115: a list waiting for its first answer is loading",
    from: "../../j5/crew/spawnedChildren",
    reaches: [
      "const j5ListWaiting = useCrewListWaiting(props.threads);",
      "(!j5ListWaiting && props.threads.some(",
      "j5ListWaiting ? connectingWorkspace(props.catalogState) : props.catalogState",
    ],
  },
  {
    file: "features/threads/ThreadNavigationSidebar.tsx",
    record: "case 115: a list waiting for its first answer is loading",
    from: "../../j5/crew/spawnedChildren",
    reaches: [
      "const j5ListWaiting = useCrewListWaiting(threads);",
      "catalogState.isLoadingConnections || j5ListWaiting",
    ],
  },
  {
    file: "features/settings/SettingsRouteScreen.tsx",
    record: "persona-settings-route: Personas settings",
    from: "",
    reaches: ['page("SettingsAgents", "person.2", gt("Agent Setup"))'],
  },
  {
    file: "features/home/useThreadListActions.ts",
    record: "case 21: archive preflight",
    from: "../../j5/archive/confirmArchive",
    reaches: ['action === "archive" && !(await confirmJ5Archive(thread))'],
  },
  {
    file: "Stack.tsx",
    record: "case 103: Agent Setup and the persona forms' routes",
    from: "./j5/agents/routes",
    reaches: ["...j5SettingsRoutes(settingsPage())"],
  },
  {
    file: "../metro.config.js",
    record: "case 113: Metro doesn't watch .j5code",
    from: "",
    reaches: ["\\.j5code["],
  },
  {
    file: "Stack.tsx",
    record: "case 101: the Inbox route",
    from: "./j5/inbox/routes",
    reaches: ["...j5InboxRoutes(pageRoute())"],
  },
  {
    file: "features/layout/workspace/WorkspaceListHeader.android.tsx",
    record: "case 102: the Inbox bell",
    from: "../../../j5/inbox/InboxBell",
    reaches: ["trailing={connectionState.hasConnections ? <InboxBell /> : null}"],
  },
  {
    file: "features/layout/workspace/WorkspaceListHeader.tsx",
    record: "case 102: the Inbox bell",
    from: "../../../j5/inbox/InboxBell",
    reaches: ['{ type: "custom" as const, element: <InboxBell /> }'],
  },
  {
    file: "features/layout/workspace/WorkspaceToolbar.tsx",
    record: "case 102: the Inbox bell",
    from: "../../../j5/inbox/InboxBell",
    reaches: ["<InboxBell />"],
  },
  {
    file: "App.tsx",
    record: "case 21: archive preflight",
    from: "./j5/archive/ArchiveWarningSheet",
    reaches: ["<ArchiveWarningHost />"],
  },
  {
    file: "Stack.tsx",
    record: "cases 98 and 114: J5 thread routes (artifacts, Crew proposal review)",
    from: "./j5/threadRoutes",
    reaches: ["...j5ThreadRoutes(THREAD_LINKING_PREFIX, pageRoute())"],
  },
  {
    file: "features/threads/ThreadDetailScreen.tsx",
    record: "case 114: J5's attention carousel above the composer",
    from: "../../j5/composer/J5ComposerControls",
    reaches: [
      "<J5ComposerControls",
      "maxHeight={pendingUserInputMaxHeight}",
      "composerBottomInset={composerBottomInset}",
      "popoverHeight={composerPopoverHeight}",
      "slot={j5Slot.controls}",
      "onAnswerFocusChange={handleOwnedInputFocusChange}",
    ],
  },
  {
    file: "features/threads/ThreadDetailScreen.tsx",
    record: "case 114: J5's answer panel takes the composer's place",
    from: "../../j5/composer/composerSlot",
    reaches: [
      "const j5Slot = useJ5ComposerSlot();",
      "j5Slot.hidesComposer;",
      "j5Slot.onOverlayLayout(event);",
      "{j5Slot.hidesComposer ? <View style={{ height: composerBottomInset }} /> : null}",
    ],
  },
  {
    file: "features/threads/ThreadFeed.tsx",
    record: "case 98: artifact link resolver",
    from: "../../j5/artifacts/artifactLinks",
    reaches: [
      "openArtifactLink(href, artifactLinkContext)",
      "artifactLinkContextMenu(href, props.workspaceRoot, m)",
      "onArtifactLinkMenuAction(href, actionId, artifactLinkContext)",
    ],
  },
  {
    file: "features/settings/SettingsRouteScreen.tsx",
    record: "case 72: Settings for someone who is not an Owner",
    from: "../../j5/sharing/settingsAccess",
    reaches: ["useShownSettingsSections(["],
  },
  {
    file: "features/settings/components/SettingsScreen.tsx",
    record: "case 72: Settings for someone who is not an Owner",
    from: "../../../j5/sharing/settingsAccess",
    reaches: ["useOwnerOnlySettingsPage(route.name, props.children)"],
  },
  {
    file: "features/archive/ArchivedThreadsRouteScreen.tsx",
    record: "case 72: Settings for someone who is not an Owner",
    from: "../../j5/sharing/settingsAccess",
    reaches: ["useOwnedSettingsTargets(savedEnvironments)"],
  },
  {
    file: "Stack.tsx",
    record: "case 72: Settings for someone who is not an Owner",
    from: "./j5/sharing/ownerOnlySettingsRoute",
    reaches: ['ownerOnlySettingsRoute(ArchivedThreadsRouteScreen, "Archive")'],
  },
  {
    file: "features/settings/settings-environment-filter.tsx",
    record: "case 72: Settings for someone who is not an Owner",
    from: "../../j5/sharing/settingsAccess",
    reaches: ["useOwnedSettingsTargets(connectedSettingsTargets(environments))"],
  },
  {
    file: "features/threads/new-task-flow-provider.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "useStartableProjects(projects)",
      "projects: startableProjects",
      "startableProjects.find((project) => project.environmentId === selectedEnvironmentId)",
    ],
  },
  {
    file: "features/threads/NewTaskRouteScreen.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "noStartableProjectState({",
      "useAddsProjectSomewhere() && catalogState.hasReadyEnvironment",
      "canAddProject={canAddProject}",
      "useCanAddProject(scratchOption?.environmentId ?? null)",
      "scratchOption !== null && canAddScratch &&",
    ],
  },
  {
    file: "features/threads/NewTaskRouteScreen.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/StartDoor",
    reaches: [
      "<StartDoor shown={!catalogState.hasReadyEnvironment || canAddProject}>",
      '<StartDoor shown={canAddProject} className="mt-1">',
    ],
  },
  {
    file: "features/home/AndroidHomeFab.android.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: ["const startsSomewhere = useStartsSomewhere();", "startsSomewhere &&"],
  },
  {
    file: "features/threads/useCanShareWithGuest.ts",
    record: "case 92: guest links are hidden (both mobile doors)",
    from: "../../j5/sharing/guestLinks",
    reaches: ["return GUEST_LINKS_OFFERED && offered;"],
  },
  {
    file: "App.tsx",
    record: "case 92: no Connect, so no device approval coordinator",
    from: "./j5/sharing/t3Connect",
    reaches: ["{T3_CONNECT_OFFERED ? <ConnectDeviceApprovalCoordinator /> : null}"],
  },
  {
    file: "features/observability/tracing.ts",
    record: "case 92: no Connect, so no connection traces and no switch for them",
    from: "",
    reaches: [
      "  if (!hasCloudPublicConfig()) return null;\n  const config = resolveCloudPublicConfig();",
    ],
  },
  {
    file: "features/workflows/WorkflowsScreen.tsx",
    record: "case 69: a server that keeps its workflows from a person is left out of Workflows",
    from: "../../j5/sharing/workflowAccess",
    reaches: ["const { environments, isReady } = useWorkflowEnvironments();"],
  },
  {
    file: "Stack.tsx",
    record: "case 69: a workflow run opened by a link on such a server says so",
    from: "./j5/sharing/workflowAccess",
    reaches: ["screen: workflowRoute(WorkflowRunRouteScreen),"],
  },
  {
    file: "features/threads/ThreadDetailScreen.tsx",
    record: "case 69: a Viewer of the open thread does not wake or un-settle it",
    from: "../../j5/sharing/guestAccess",
    reaches: [
      "useThreadLevelWrites(props.environmentId, props.selectedThread.id) && !triageDenied;",
    ],
  },
  {
    file: "features/threads/git/ThreadRepositoryRows.tsx",
    record: "case 73: a Viewer of the thread is not offered adding a repository to it",
    from: "../../../j5/sharing/guestAccess",
    reaches: ["useThreadLevelWrites(threadRef.environmentId, threadRef.threadId) && permitted;"],
  },
  {
    file: "features/threads/FeedbackRequestCard.tsx",
    record: "feedback-request-writers: a Viewer of the thread does not answer its feedback request",
    from: "../../j5/sharing/guestAccess",
    reaches: ["useThreadLevelWrites(props.environmentId, props.item.threadId) && permitted;"],
  },
  {
    file: "features/threads/LinkedThreadSheet.tsx",
    record: "link-pairing-not-supported: no Connect shortcut on a read-only linked thread",
    from: "../../j5/connection/linkPairing",
    reaches: ["{LINK_PAIRING_OFFERED ? props.action : null}"],
  },
  {
    file: "features/threads/ThreadHeader.tsx",
    record: "case 90: the split-view compose button follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "const startsSomewhere = useStartsSomewhere();",
      "onCompose={props.draft || !startsSomewhere ? undefined : startNewTask}",
    ],
  },
  {
    file: "features/layout/workspace/AndroidWorkspaceNavigation.android.tsx",
    record: "case 90: the rail's New button follows the person's level",
    from: "../../../j5/sharing/startAccess",
    reaches: [
      "const startsSomewhere = useStartsSomewhere();",
      "newEnabled={connectionState.hasConnections && startsSomewhere}",
    ],
  },
  {
    file: "features/layout/WorkspaceEmptyDetail.tsx",
    record: "case 90: the empty pane's New thread follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "const startsSomewhere = useStartsSomewhere();",
      "props.onStartNewTask && startsSomewhere &&",
    ],
  },
  {
    file: "features/layout/workspace/WorkspaceListEmptyDetail.tsx",
    record: "case 90: the split-view list's New task follows the person's level",
    from: "../../../j5/sharing/startAccess",
    reaches: ["const startsSomewhere = useStartsSomewhere();", "{startsSomewhere ? ("],
  },
  {
    file: "features/layout/workspace/useWorkspaceCompose.ts",
    record: "case 90: starting follows the person's level",
    from: "../../../j5/sharing/startAccess",
    reaches: ["const startsSomewhere = useStartsSomewhere();", "!startsSomewhere ||"],
  },
  {
    file: "features/keyboard/HardwareKeyboardCommandProvider.tsx",
    record: "case 90: the New thread shortcut follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "const startsSomewhere = useStartsSomewhere();",
      'if (startsSomewhere) commands.add("newTask");',
      'else commands.delete("newTask");',
    ],
  },
  {
    file: "features/threads/thread-list-v2-items.tsx",
    record: "case 90: starting a thread or a project from a thread row follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "useCanStartTaskIn(thread.environmentId, thread.projectId)",
      "...(thread.branch && canStartOnBranch",
      "useCanAddProject(thread.environmentId) && canTurnThreadIntoProject(thread)",
    ],
  },
  {
    file: "features/threads/thread-list-v2-items.tsx",
    record: "case 71: a thread row's Archive and Delete are an Owner's",
    from: "../../j5/sharing/threadMenuAccess",
    reaches: ["useOwnersThreadMenuActions(thread.environmentId, upstreamMenuActions)"],
  },
  {
    file: "features/pull-requests/usePullRequestThreads.ts",
    record: "case 90: starting a thread from a pull request follows the person's project level",
    from: "../../j5/sharing/startAccess",
    reaches: ["useCanStartTaskIn(target.environmentId, target.input.projectId)"],
  },
  {
    file: "features/keyboard/CommandPalette.tsx",
    record: "case 90: the palette's New thread, Add project and Triage follow the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "const startableProjects = useStartableProjects(projects);",
      '(key !== "newTask" || startsSomewhere) && (key !== "addProject" || addsProject)',
      "activeProject && startableProjects.includes(activeProject)",
      "const openProjects = startableProjects.filter(",
      "useCanAddProject(triageEnvironmentId)",
    ],
  },
  {
    file: "features/threads/NewTaskDraftScreen.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "useCanStartTaskIn(",
      "readCanStartTaskIn(selectedProject.environmentId, selectedProject.id)",
    ],
  },
  {
    file: "features/threads/ThreadFeed.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: ["useCanForkThread(props.environmentId, props.projectedItem.sourceThreadId)"],
  },
  {
    file: "features/projects/AddProjectScreen.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "useCanAddProject(selectedEnvironment?.environmentId ?? null)",
      "disabled={!isConnected || !canCreateProject}",
      "disabled={isSubmitting || !canCreateProject || trimmedName.length === 0}",
    ],
  },
  {
    file: "features/layout/AdaptiveWorkspaceLayout.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: ["const projects = useStartableProjects(useProjects());"],
  },
  {
    file: "features/threads/ThreadRouteScreen.tsx",
    record: "case 90: starting follows the person's level",
    from: "../../j5/sharing/startAccess",
    reaches: [
      "const projects = useStartableProjects(useProjects());",
      "offersSideChat={composer.sideChatUnavailableReason === null && canForkThread}",
    ],
  },
  {
    file: "App.tsx",
    record: "branding: mobile OS identity and links",
    from: "../../../scripts/lib/j5-branding.ts",
    reaches: [
      "J5_BRANDING.mobile.production.scheme",
      "J5_BRANDING.mobile.development.scheme",
      "J5_BRANDING.mobile.preview.scheme",
    ],
  },
  {
    file: "App.tsx",
    record: "case 70: the name question",
    from: "./j5/sharing/NameQuestion",
    reaches: ["<NameQuestionHost />"],
  },
  {
    file: "features/connection/permissionUpdateNotice.ts",
    record: "case 73: no pair-again notice for a person",
    from: "../../j5/sharing/upstreamNotices",
    reaches: ["get(permissionNoticeEnvironmentIdsAtom).has(environmentId)"],
  },
  {
    file: "connection/runtime.ts",
    record: "case 70: session renewal",
    from: "@t3tools/client-runtime/j5/sessionRenewal",
    reaches: ["Layer.provideMerge(J5SessionRenewal.layer)"],
  },
  {
    file: "features/connection/pairing.ts",
    record: "branding: pairing QR handling",
    from: "../../../../../scripts/lib/j5-branding.ts",
    reaches: ["J5_BRANDING.mobile.production.scheme"],
  },
  {
    file: "widgets/AgentActivity.tsx",
    record: "branding: Agent Activity widget",
    from: "../../../../scripts/lib/j5-branding.ts",
    reaches: ["J5_BRANDING.mobile.production.scheme"],
  },
  {
    file: "components/CompactBrandTitle.tsx",
    record: "branding: user-visible copy and marks",
    from: "../j5/branding/J5Wordmark",
    reaches: ["<J5Wordmark "],
  },
  {
    file: "features/threads/thread-work-log.tsx",
    record: "branding: user-visible copy and marks",
    from: "../../j5/branding/J5Wordmark",
    reaches: ["<J5Wordmark "],
  },
  {
    file: "features/threads/ThreadFeed.tsx",
    record: "case 136: MCP apps display",
    from: "../../j5/mcpApps/J5McpAppRow",
    reaches: ["<J5McpAppRow"],
  },
  {
    file: "lib/threadActivity.ts",
    record: "case 136: MCP apps display",
    from: "../j5/mcpApps/mcpAppDisplay.logic",
    reaches: [
      "if (options?.hideMcpApps) dropMcpAppEntries(entries, entryRows);",
      "previous.hideMcpApps === options?.hideMcpApps",
      "hideMcpApps: options?.hideMcpApps,",
    ],
  },
  {
    file: "state/use-thread-composer-state.ts",
    record: "case 136: MCP apps display",
    from: "../j5/mcpApps/mcpAppDisplay",
    reaches: ['const hideMcpApps = useMcpAppDisplay() === "off";', "      hideMcpApps,\n"],
  },
  {
    file: "features/settings/SettingsAppearanceRouteScreen.tsx",
    record: "case 136: MCP apps display",
    from: "../../j5/mcpApps/McpAppsAppearanceSection",
    reaches: ["<McpAppsAppearanceSection />"],
  },
  {
    file: "features/settings/settings-search.ts",
    record: "case 136: MCP apps display",
    from: "../../j5/mcpApps/searchTerms",
    reaches: ["...J5_MCP_APP_SEARCH_TERMS,"],
  },
];

const readUpstream = (file: string) =>
  NodeFS.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

describe("upstream mobile files still reach J5 code", () => {
  it.each(SEAMS)("$file ($record)", ({ file, from, reaches }) => {
    const source = readUpstream(file);
    if (from !== "") expect(source).toContain(`from "${from}"`);
    for (const code of reaches) expect(source).toContain(code);
  });
});
