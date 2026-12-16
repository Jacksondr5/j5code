export const remoteWorktreeRefusal = (message: string) =>
  message.replace(
    "t3_thread_launch with environmentId and a worktree workspaceStrategy",
    'j5_spawn_agent with environment_id and workspace: { type: "worktree" }',
  );
