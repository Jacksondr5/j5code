import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { msg } from "gt-react";

import { m } from "../../i18n/messages";
import { newMessageId, randomUUID } from "../../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readProjects } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { buildThreadRouteParams } from "../../threadRoutes";

interface StartVaultSetupTurnArgs {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly commandId: CommandId;
    readonly threadId: ThreadId;
    readonly createdAt: string;
    readonly message: {
      readonly messageId: ReturnType<typeof newMessageId>;
      readonly role: "user";
      readonly text: string;
      readonly attachments: ReadonlyArray<never>;
    };
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: "default";
    readonly bootstrap: {
      readonly createThread: {
        readonly projectId: ProjectId;
        readonly title: string;
        readonly modelSelection: ModelSelection;
        readonly runtimeMode: RuntimeMode;
        readonly interactionMode: "default";
        readonly branch: null;
        readonly worktreePath: null;
        readonly createdAt: string;
      };
    };
  };
}

type StartTurnFn = (args: StartVaultSetupTurnArgs) => Promise<AtomCommandResult<unknown, unknown>>;

export type StartVaultSetupThreadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly errorMessage: string };

/**
 * Start a real server-persisted setup interview thread via `threadEnvironment.startTurn` so the
 * agent immediately reads `BOOTSTRAP.md` and asks Question 1 without leaving an unsent draft.
 */
export async function startVaultSetupThread(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly vaultName: string;
  readonly isConvert: boolean;
  readonly startTurn: StartTurnFn;
  readonly navigate: (opts: {
    readonly to: "/$environmentId/$threadId";
    readonly params: ReturnType<typeof buildThreadRouteParams>;
  }) => Promise<unknown> | void;
}): Promise<StartVaultSetupThreadResult> {
  const serverConfig = appAtomRegistry.get(environmentServerConfigsAtom).get(input.environmentId);
  const targetServerSettings = serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
  const providers = serverConfig?.providers ?? [];
  const project = readProjects().find(
    (candidate) =>
      candidate.environmentId === input.environmentId && candidate.id === input.projectId,
  );
  const projectSettings = resolveProjectSettings(
    targetServerSettings,
    project?.id ?? null,
    project,
  );
  const configuredDefault = projectSettings.settings.defaultModelSelection ?? null;
  const providerDefault = resolveProjectDefaultProviderModelSelection(
    providers,
    targetServerSettings,
    input.projectId,
  );
  const resolved = resolveNewThreadModelSelection({
    defaultSelection: configuredDefault ?? providerDefault,
    fallbackSelection: targetServerSettings.fallbackModelSelection ?? null,
    providers,
    settings: targetServerSettings,
    projectId: input.projectId,
    now: Date.now(),
  });
  const modelSelection = resolved.selection ?? configuredDefault ?? providerDefault;
  if (!modelSelection) {
    return {
      ok: false,
      errorMessage: m(
        msg("No ready agent provider is available on this server to start the setup interview."),
      ),
    };
  }

  const runtimeMode = projectSettings.settings.defaultRuntimeMode;
  const createdAt = new Date().toISOString();
  const prompt = input.isConvert
    ? `Read BOOTSTRAP.md in the imported Memory Vault "${input.vaultName}" using j5_vault_list and j5_vault_read, inventory the existing notes, and interview me one question per turn to reorganize it into PARA safely.`
    : `Read BOOTSTRAP.md and AGENTS.md in the new Memory Vault "${input.vaultName}" using j5_vault_list and j5_vault_read, then interview me one question per turn to set it up for my needs.`;
  const title = input.isConvert
    ? `Convert ${input.vaultName} to PARA`
    : `Set up ${input.vaultName}`;

  const result = await input.startTurn({
    environmentId: input.environmentId,
    input: {
      commandId: CommandId.make(randomUUID()),
      threadId: input.threadId,
      createdAt,
      message: {
        messageId: newMessageId(),
        role: "user",
        text: prompt,
        attachments: [],
      },
      modelSelection,
      runtimeMode,
      interactionMode: "default",
      bootstrap: {
        createThread: {
          projectId: input.projectId,
          title,
          modelSelection,
          runtimeMode,
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdAt,
        },
      },
    },
  });

  if (result._tag === "Failure") {
    if (isAtomCommandInterrupted(result)) {
      return {
        ok: false,
        errorMessage: m(msg("Starting the setup thread was interrupted.")),
      };
    }
    const err = squashAtomCommandFailure(result);
    return {
      ok: false,
      errorMessage:
        thrownErrorMessage(err, m) ?? m(msg("Could not start the Memory Vault setup thread.")),
    };
  }

  const threadRef = scopeThreadRef(input.environmentId, input.threadId);
  await waitForAtomValue({
    registry: appAtomRegistry,
    atom: environmentThreadShells.threadShellAtom(threadRef),
    predicate: (thread) => thread !== null,
    timeoutMs: 5_000,
  });
  await input.navigate({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams(threadRef),
  });
  return { ok: true };
}
