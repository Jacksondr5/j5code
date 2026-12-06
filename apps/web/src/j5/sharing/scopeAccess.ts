import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import type { PersonScope, ProjectOrThreadScope, ScopePeople } from "@t3tools/contracts/j5";
import { useGT, useMessages } from "gt-react";
import { useEffect } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProject, useThreadShell, useThreadShells } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { type AccessRow, accessRowsForServer, accessRowsFromScope } from "./people.logic";
import { useRereadWhenListed } from "./sharedConversation";
import { peopleQuery, readFailureMessage, sharingManage } from "./sharingManage";

/**
 * A thing that can be shared, by the names a person knows it by: "Share <title>" and a line
 * saying what it is, with the project whose icon goes beside it.
 */
export function useScopeTitle(environmentId: EnvironmentId, scope: PersonScope | null) {
  const server = useEnvironment(environmentId);
  const thread = useThreadShell(
    scope?.kind === "thread" ? scopeThreadRef(environmentId, scope.threadId) : null,
  );
  const project = useProject(
    scope?.kind === "project"
      ? scopeProjectRef(environmentId, scope.projectId)
      : thread === null
        ? null
        : scopeProjectRef(environmentId, thread.projectId),
  );
  const projectThreads = useThreadShells(scope?.kind === "project").filter(
    (shell) =>
      scope?.kind === "project" &&
      shell.environmentId === environmentId &&
      shell.projectId === scope.projectId,
  ).length;
  const gt = useGT();
  if (scope === null) return { title: null, detail: null, project: null };
  switch (scope.kind) {
    case "server":
      return {
        title: scopeTitleOf("server", server?.label ?? null),
        detail: gt("Whole server"),
        project: null,
      };
    case "project":
      return {
        title: scopeTitleOf("project", project?.title ?? null),
        detail: gt(
          "{count, plural, one {Project · {count} thread} other {Project · {count} threads}}",
          { count: projectThreads },
        ),
        project,
      };
    case "thread":
      return {
        title: scopeTitleOf("thread", thread?.title ?? null),
        detail:
          project === null
            ? gt("Thread", { $context: "noun, what is being shared" })
            : gt("Thread in {project}", { project: project.title }),
        project,
      };
  }
}

/**
 * What is shared, for a sentence to name: its title, or which stand-in reads in its place when
 * the client has no title for it. Sentences pick their words with `select` on `where`.
 */
export interface ScopeTitle {
  readonly where: "named" | "server" | "project" | "thread";
  readonly title: string;
}

const scopeTitleOf = (kind: "server" | "project" | "thread", title: string | null): ScopeTitle =>
  title === null ? { where: kind, title: "" } : { where: "named", title };

/**
 * Who reaches one thread or project, as the server tells anyone who reaches it (AC26). The
 * server counts each time its answer changes, and the answer is asked again then.
 */
export function useScopePeople(
  environmentId: EnvironmentId | null,
  scope: ProjectOrThreadScope | null,
): { readonly data: ScopePeople | null; readonly error: string | null } {
  const messages = useMessages();
  const key = scope === null || environmentId === null ? null : JSON.stringify(scope);
  const target =
    key === null || environmentId === null
      ? null
      : { environmentId, input: { scope: JSON.parse(key) as ProjectOrThreadScope } };
  const query = target === null ? null : sharingManage.scopePeople(target);
  const changes = target === null ? null : sharingManage.scopePeopleChanges(target);
  const people = useEnvironmentQuery(query);
  const revision = useEnvironmentQuery(changes).data?.revision;
  useRereadWhenListed(
    environmentId,
    scope?.kind === "thread" ? scope.threadId : null,
    query,
    changes,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- rereads who reaches a scope when the server's change counter moves.
  useEffect(() => {
    if (query !== null && revision !== undefined && revision > 0) appAtomRegistry.refresh(query);
  }, [query, revision]);
  return { data: people.data, error: readFailureMessage(people, environmentId, messages) };
}

/**
 * Everyone who reaches a thing, as the Share dialog lists them: from who reaches a thread or
 * project, or, for the whole server, from an Owner's list of everyone on it.
 */
export function useAccessRows(
  environmentId: EnvironmentId,
  scope: PersonScope | null,
): { readonly rows: ReadonlyArray<AccessRow> | null; readonly error: string | null } {
  const messages = useMessages();
  const narrow = scope === null || scope.kind === "server" ? null : scope;
  const scoped = useScopePeople(environmentId, narrow);
  const everyone = useEnvironmentQuery(
    scope?.kind === "server" ? peopleQuery(environmentId) : null,
  );
  if (scope === null) return { rows: null, error: null };
  if (scope.kind === "server") {
    return {
      rows: everyone.data === null ? null : accessRowsForServer(everyone.data.people),
      error: readFailureMessage(everyone, environmentId, messages),
    };
  }
  return {
    rows: scoped.data === null ? null : accessRowsFromScope(scoped.data.people, scope),
    error: scoped.error,
  };
}
