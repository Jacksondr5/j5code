import * as AcpRegistryRuntimeCoordinator from "@t3tools/provider-acp-registry/server/AcpRegistryRuntimeCoordinator";
import * as AcpRegistrySupport from "@t3tools/provider-acp-registry/server/AcpRegistrySupport";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as RelayClient from "@t3tools/shared/relayClient";
import { VcsProcessSpawnError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as WorkspacePreviewRevisions from "../../assets/WorkspacePreviewRevisions.ts";
import * as FeedbackStore from "../../feedback/FeedbackStore.ts";
import * as McpSignIn from "../../mcpApps/McpSignIn.ts";
import * as PeerClientPairing from "../../peer/PeerClientPairing.ts";
import * as PeerThreadRelay from "../../peer/PeerThreadRelay.ts";
import * as WorkflowRuntime from "../../workflows/WorkflowRuntime.ts";
import * as Workflows from "../../workflows/Workflows.ts";
// oxlint-disable-next-line t3code/no-layout-command-approval-writes -- test-only mock layer supplying ws.ts RPC dependencies
import * as LayoutCommandApprovalWrites from "../../workspace/LayoutCommandApprovalWrites.ts";
import * as TaskFolders from "../../workspace/TaskFolders.ts";
import * as WorkspaceFolders from "../../workspace/WorkspaceFolders.ts";

import * as AssetSigner from "../../assets/AssetSigner.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import * as CheckpointDiffQuery from "../../checkpointing/CheckpointDiffQuery.ts";
import * as NpmRelease from "../../cloud/npmRelease.ts";
import * as ServerSelfUpdate from "../../cloud/selfUpdate.ts";
import * as DeviceService from "../../device/DeviceService.ts";
import * as ProcessDiagnostics from "../../diagnostics/ProcessDiagnostics.ts";
import * as ProcessResourceMonitor from "../../diagnostics/ProcessResourceMonitor.ts";
import * as TraceDiagnostics from "../../diagnostics/TraceDiagnostics.ts";
import * as DirectEndpoints from "../../environment/DirectEndpoints.ts";
import * as RemoteOpenTargets from "../../environment/RemoteOpenTargets.ts";
import * as EnvironmentTheme from "../../environmentTheme.ts";
import * as GitWorkflowService from "../../git/GitWorkflowService.ts";
import * as GuestShareService from "../../guest/GuestShareService.ts";
import * as IssueService from "../../issue/IssueService.ts";
import * as IssueTrackerConnections from "../../issue/IssueTrackerConnections.ts";
import * as Keybindings from "../../keybindings.ts";
import * as McpAppRequests from "../../mcpApps/McpAppRequests.ts";
import * as OtlpEndpointCheck from "../../observability/OtlpEndpointCheck.ts";
import * as CommandOutputHub from "../../orchestration-v2/CommandOutputHub.ts";
import * as NativeChildWorkQuery from "../../orchestration-v2/NativeChildWorkQuery.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as PullRequestSyncReactor from "../../orchestration-v2/PullRequestSyncReactor.ts";
import * as ThreadIssueService from "../../orchestration-v2/ThreadIssueService.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadSearch from "../../orchestration-v2/ThreadSearch.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import * as PeerLinkRequests from "../../peer/PeerLinkRequests.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as DatabaseStorage from "../../persistence/DatabaseStorage.ts";
import * as OrchestrationEventStore from "../../persistence/OrchestrationEventStore.ts";
import * as PreviewManager from "../../preview/Manager.ts";
import * as PortScanner from "../../preview/PortScanner.ts";
import * as ServerBrowser from "../../preview/ServerBrowser.ts";
import * as ExternalLauncher from "../../process/externalLauncher.ts";
import * as AgentSessionImporter from "../../project/AgentSessionImporter.ts";
import * as AgentSessionScanner from "../../project/AgentSessionScanner.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "../../project/ProjectCloneTracker.ts";
import * as ProjectEnrichment from "../../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../../project/ProjectFaviconResolver.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../../project/ProjectSetupScriptRunner.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import * as ScratchThreadPromotion from "../../project/ScratchThreadPromotion.ts";
import * as WorktreeSetupTracker from "../../project/WorktreeSetupTracker.ts";
import * as AcpRegistrySessions from "../../provider/AcpRegistrySessions.ts";
import * as AntigravityInstallation from "../../provider/AntigravityInstallation.ts";
import * as CodexInstallation from "../../provider/CodexInstallation.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ModelManifest from "../../provider/ModelManifest.ts";
import * as ProviderAuthService from "../../provider/ProviderAuthService.ts";
import * as ProviderInstallationGate from "../../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../../provider/ProviderInstanceRegistry.ts";
import * as ProviderMaintenanceRunner from "../../provider/providerMaintenanceRunner.ts";
import * as ProviderInstallation from "../../provider/providerInstallation.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as PullRequestReviewGuideService from "../../pullRequest/PullRequestReviewGuideService.ts";
import * as PullRequestService from "../../pullRequest/PullRequestService.ts";
import * as HostResources from "../../resourceTelemetry/HostResources.ts";
import * as ResourceTelemetry from "../../resourceTelemetry/ResourceTelemetry.ts";
import * as ReviewService from "../../review/ReviewService.ts";
import * as ScheduledTasks from "../../scheduledTasks/ScheduledTaskService.ts";
import * as SecretCheck from "../../secrets/SecretCheck.ts";
import * as SecretRequests from "../../secrets/SecretRequests.ts";
import * as ServerLifecycleEvents from "../../serverLifecycleEvents.ts";
import * as ServerRuntimeStartup from "../../serverRuntimeStartup.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as SourceControlDiscovery from "../../sourceControl/SourceControlDiscovery.ts";
import * as SourceControlRepositoryService from "../../sourceControl/SourceControlRepositoryService.ts";
import * as SourceControlSignIn from "../../sourceControl/SourceControlSignIn.ts";
import * as StorageCleanup from "../../storageCleanup.ts";
import * as AnalyticsService from "../../telemetry/AnalyticsService.ts";
import * as TerminalManager from "../../terminal/Manager.ts";
import * as TextGenerators from "../../textGeneration/TextGenerators.ts";
import * as TriageService from "../../triage/TriageService.ts";
import * as UsageLimitSources from "../../usage/UsageLimitSources.ts";
import * as UsageService from "../../usage/UsageService.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as VcsProvisioningService from "../../vcs/VcsProvisioningService.ts";
import * as VcsStatusBroadcaster from "../../vcs/VcsStatusBroadcaster.ts";
import * as WorkspaceEntries from "../../workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "../../workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "../../workspace/WorkspacePaths.ts";
import { AgentCrewInstanceService } from "../a2a/AgentCrewInstanceService.ts";
import { ClientActionsService } from "../a2a/ClientActionsService.ts";
import { ClientReadsService } from "../a2a/ClientReadsService.ts";
import { EnvironmentLinkService } from "../a2a/EnvironmentLinkService.ts";
import { PeerAdminService } from "../a2a/PeerAdminService.ts";
import { ArtifactDeletion } from "../artifacts/ArtifactDeletion.ts";
import { PlaybookStore } from "../playbooks/PlaybookStore.ts";
import { SharedConversation } from "../sharing/SharedConversation.ts";
import { SharedThreads } from "../sharing/SharedThreads.ts";

/**
 * What upstream's `/ws` route needs besides auth and J5's sharing services, for a test that
 * serves the real route and calls only J5's access and sign-in RPCs over it. Each is a mock that
 * fails if called, as in upstream's `ws.test.ts`; a service `ws.ts` starts to need fails the
 * harness's typecheck.
 */
const unused = Layer.mergeAll(
  Layer.mock(DocumentText.DocumentText)({}),
  Layer.mock(SecretCheck.SecretCheck)({}),
  Layer.mock(WorkspacePaths.WorkspacePaths)({}),
  Layer.mock(TraceDiagnostics.TraceDiagnostics)({}),
  Layer.mock(TriageService.TriageService)({}),
  Layer.mock(TextGenerators.TextGenerators)({}),
  Layer.mock(ProjectFaviconResolver.ProjectFaviconResolver)({}),
  Layer.mock(ProjectEnrichment.ProjectEnrichmentService)({}),
  Layer.mock(AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator)({}),
  Layer.mock(AcpRegistrySupport.AcpRegistryCatalog)({}),
  Layer.mock(AcpRegistrySessions.AcpRegistrySessions)({}),
  Layer.mock(AgentSessionImporter.AgentSessionImporter)({}),
  Layer.mock(AgentSessionScanner.AgentSessionScanner)({}),
  Layer.mock(AntigravityInstallation.AntigravityInstallation)({ managedDirectory: "/unused" }),
  Layer.mock(BackgroundPolicy.BackgroundPolicy)({}),
  Layer.mock(CheckpointDiffQuery.CheckpointDiffQuery)({}),
  Layer.mock(NativeChildWorkQuery.NativeChildWorkQuery)({}),
  Layer.mock(CommandOutputHub.CommandOutputHub)({}),
  ThreadViewers.layer,
  Layer.mock(CodexInstallation.CodexInstallation)({ managedDirectory: "/unused" }),
  Layer.mock(DeviceService.DeviceService)({}),
  Layer.mock(EnvironmentTheme.EnvironmentThemeService)({}),
  Layer.mock(GitWorkflowService.GitWorkflowService)({}),
  Layer.mock(HostResources.HostResources)({}),
  Layer.mock(McpAppRequests.McpAppRequests)({}),
  Layer.mock(ModelManifest.ModelManifest)({}),
  Layer.mock(OrchestrationEventStore.OrchestrationEventStore)({}),
  Layer.mock(Orchestrator.OrchestratorV2)({}),
  Layer.mock(OtlpEndpointCheck.OtlpEndpointCheck)({}),
  Layer.mock(PeerLinks.PeerLinks)({}),
  Layer.mock(PeerLinkRequests.PeerLinkRequests)({}),
  Layer.mock(PortScanner.PortDiscovery)({ trackAgent: () => () => undefined }),
  Layer.mock(PreviewManager.PreviewManager)({}),
  Layer.mock(ProcessDiagnostics.ProcessDiagnostics)({}),
  Layer.mock(ProcessResourceMonitor.ProcessResourceMonitor)({}),
  Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({}),
  Layer.mock(ProjectService.ProjectService)({}),
  Layer.mock(ProjectSetupScriptRunner.ProjectSetupScriptRunner)({}),
  Layer.mock(ProjectStore.ProjectStoreV2)({}),
  Layer.mock(ProviderAuthService.ProviderAuthService)({}),
  Layer.mock(ProviderInstallation.ProviderInstallation)({}),
  Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({}),
  Layer.mock(ProviderLatestVersions.ProviderLatestVersions)({}),
  Layer.mock(ProviderMaintenanceRunner.ProviderMaintenanceRunner)({}),
  Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({}),
  Layer.mock(PullRequestReviewGuideService.PullRequestReviewGuideService)({}),
  Layer.mock(PullRequestService.PullRequestService)({}),
  Layer.mock(IssueService.IssueService)({}),
  Layer.mock(ThreadIssueService.ThreadIssueService)({}),
  Layer.mock(IssueTrackerConnections.IssueTrackerConnections)({}),
  Layer.mock(PullRequestSyncReactor.PullRequestSyncReactor)({}),
  Layer.mock(RelayClient.RelayClient)({}),
  Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
  Layer.mock(ResourceTelemetry.ResourceTelemetry)({}),
  Layer.mock(ReviewService.ReviewService)({}),
  Layer.mock(ScheduledTasks.ScheduledTaskService)({}),
  Layer.mock(SecretRequests.SecretRequests)({}),
  Layer.mock(SecretResolver.SecretResolver)({}),
  Layer.mock(GuestShareService.GuestShareService)({}),
  Layer.mock(ServerLifecycleEvents.ServerLifecycleEvents)({}),
  Layer.mock(ServerRuntimeStartup.ServerRuntimeStartup)({}),
  Layer.mock(ServerSelfUpdate.ServerSelfUpdate)({}),
  Layer.mock(NpmRelease.NpmRelease)({}),
  Layer.mock(SourceControlDiscovery.SourceControlDiscovery)({}),
  Layer.mock(SourceControlRepositoryService.SourceControlRepositoryService)({}),
  Layer.mock(SourceControlSignIn.SourceControlSignIn)({}),
  Layer.mock(StorageCleanup.StorageCleanup)({}),
  Layer.mock(DatabaseStorage.DatabaseStorage)({}),
  Layer.mock(TerminalManager.TerminalManager)({}),
  Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
  Layer.mock(ThreadManagement.ThreadManagementService)({}),
  Layer.mock(ThreadSearch.ThreadSearch)({}),
  Layer.mock(UsageService.UsageService)({}),
  Layer.mock(VcsProvisioningService.VcsProvisioningService)({}),
  Layer.mock(VcsStatusBroadcaster.VcsStatusBroadcaster)({}),
  Layer.mock(WorkspaceEntries.WorkspaceEntries)({}),
  Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({}),
  Layer.mock(WorkspaceFolders.WorkspaceFolders)({}),
  Layer.mock(TaskFolders.TaskFolders)({}),
  Layer.mock(LayoutCommandApprovalWrites.LayoutCommandApprovalWrites)({}),
  Layer.mock(WorkspacePreviewRevisions.WorkspacePreviewRevisions)({}),
  Layer.mock(FeatureFlags.FeatureFlags)({
    secretProviders: false,
    tanstackSource: false,
    githubAppClientId: Option.none(),
  }),
  Layer.mock(FeedbackStore.FeedbackStore)({}),
  Layer.mock(McpSignIn.McpSignIn)({}),
  Layer.mock(PeerClientPairing.PeerClientPairing)({}),
  Layer.mock(PeerThreadRelay.PeerThreadRelay)({}),
  Layer.mock(Workflows.Workflows)({}),
  Layer.mock(WorkflowRuntime.WorkflowDefinitions)({}),
  Layer.mock(WorktreeSetupTracker.WorktreeSetupTracker)({}),
  Layer.mock(ServerBrowser.ServerBrowser)({ profileReporter: Effect.succeed(() => Effect.void) }),
  Layer.mock(AnalyticsService.AnalyticsService)({
    recordOwners: () => Effect.void,
    record: () => Effect.succeed(true),
  }),
  Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
  Layer.mock(ScratchThreadPromotion.ScratchThreadPromotion)({}),
  Layer.mock(ProviderRegistry.ProviderRegistry)({}),
  Layer.mock(UsageLimitSources.UsageLimitSources)({}),
  Layer.mock(ExternalLauncher.ExternalLauncher)({}),
  Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
  Layer.mock(DirectEndpoints.DirectEndpoints)({}),
  // Source control is discovered when a socket opens; there is none here.
  Layer.mock(VcsProcess.VcsProcess)({
    run: (input) =>
      Effect.fail(
        new VcsProcessSpawnError({
          operation: input.operation,
          command: input.command,
          cwd: input.cwd,
          cause: "No source control in the ways-in harness",
        }),
      ),
  }),
  ProviderInstallationGate.layer,
);

/** J5's services `ws.ts` reads that these flows never reach. */
const unusedJ5 = Layer.mergeAll(
  Layer.mock(SharedConversation)({}),
  Layer.mock(AgentCrewInstanceService)({}),
  Layer.mock(PlaybookStore)({}),
  Layer.mock(ClientActionsService)({}),
  Layer.mock(ClientReadsService)({}),
  Layer.mock(PeerAdminService)({}),
  Layer.mock(EnvironmentLinkService)({}),
  Layer.mock(ArtifactDeletion)({}),
  Layer.mock(SharedThreads)({}),
);

/** The config sources upstream's route reads when a socket opens, over the server's database. */
const configSources = Layer.mergeAll(
  Keybindings.layer,
  AssetSigner.layer,
  ServerSettings.layer,
).pipe(Layer.provide(ServerSecretStore.layer));

export const layerUpstreamWsServices = Layer.mergeAll(unused, unusedJ5, configSources);
