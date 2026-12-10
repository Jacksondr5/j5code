import { ownerOnlySettingsNotice } from "@t3tools/client-runtime/j5/sharing";
import type { EnvironmentId } from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { type ReactNode } from "react";

import {
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
} from "../../components/settings/settingsSearch";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { WorkspacePageContainer } from "../../components/WorkspacePageContainer";
import { useEnvironment, useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useOwnedEnvironmentIds, useOwnerSomewhere, useWritesSomewhere } from "./access";
import {
  LICENSES_PATH,
  MEMORY_VAULTS_PATH,
  settingsNavGroups,
  settingsPageShown,
  type SettingsNavGroup,
} from "./settingsAccess.logic";

// Upstream's nav keys and labels each group by its heading, so the licenses group has a hidden one.
const LICENSES_GROUP: SettingsNavGroup<SettingsPath> = {
  heading: SETTINGS_SECTION_LABELS[LICENSES_PATH],
  headingHidden: true,
  paths: [LICENSES_PATH],
};

/** Settings' sidebar groups as this person sees them; see `settingsNavGroups`. */
export function useSettingsNavGroups(groups: ReadonlyArray<SettingsNavGroup<SettingsPath>>) {
  return settingsNavGroups(groups, useSettingsAccess(), LICENSES_GROUP);
}

function useSettingsAccess() {
  const { environments } = useEnvironments();
  const owned = useOwnedEnvironmentIds();
  const memoryVaultsEnabled = environments.some(
    (environment) =>
      owned.has(environment.environmentId) &&
      environment.serverConfig?.settings.memoryVaultsEnabled === true,
  );
  return {
    ownerSomewhere: useOwnerSomewhere() === true,
    writesSomewhere: useWritesSomewhere(),
    memoryVaultsEnabled,
  };
}

/** Settings search finds only the pages a person is shown (AC28). */
export function useShownSettingsSearchItems<Item extends { readonly to: string }>(
  items: ReadonlyArray<Item>,
): ReadonlyArray<Item> {
  const access = useSettingsAccess();
  const filtered = access.memoryVaultsEnabled
    ? items
    : items.filter((item) => item.to !== MEMORY_VAULTS_PATH);
  return access.ownerSomewhere
    ? filtered
    : filtered.filter((item) => settingsPageShown(item.to, access));
}

/**
 * Shows someone who owns no connected server a notice in place of a page that is not theirs
 * (AC29), so a link to it, such as a thread's "Manage scheduled tasks", or an address kept from
 * before shows nothing it should not and still lands somewhere.
 */
export function SettingsPageGate({
  pathname,
  children,
}: {
  readonly pathname: string;
  readonly children: ReactNode;
}) {
  const ownerSomewhere = useOwnerSomewhere();
  const writesSomewhere = useWritesSomewhere();
  // Only an answer replaces a page: an Owner reloading one of their pages keeps it, and a
  // server still being asked holds no page back. The server refuses what is not theirs to read.
  if (
    ownerSomewhere !== false ||
    settingsPageShown(pathname, { ownerSomewhere: false, writesSomewhere })
  ) {
    return children;
  }
  return <OwnerOnlySettingsNotice />;
}

// Drawn as Settings draws a page, without upstream's "Applying settings for…" line: the person
// owns none of the servers that line would name.
function OwnerOnlySettingsNotice() {
  // A link names the server it is for, such as a thread's "Manage scheduled tasks".
  const linked = useLocation({
    select: (location) => {
      const search = location.search as Record<string, unknown>;
      const id = search.environmentId ?? search.machine;
      return typeof id === "string" ? (id as EnvironmentId) : null;
    },
  });
  const linkedServer = useEnvironment(linked);
  const primary = useEnvironment(usePrimaryEnvironmentId());
  const notice = ownerOnlySettingsNotice(
    {
      serverName: linkedServer?.label ?? primary?.label ?? null,
      writesSomewhere: useWritesSomewhere(),
    },
    useMessages(),
  );
  return (
    <div
      className="topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto"
      data-settings-page-scroll
    >
      <WorkspacePageContainer width="readable">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{notice.title}</EmptyTitle>
            <EmptyDescription>{notice.body}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </WorkspacePageContainer>
    </div>
  );
}

/**
 * The servers Settings manages: only those the person owns (AC27). Upstream applies a change to
 * every listed server and disables a row unless all of them allow it, so a server the person
 * does not own would grey out an Owner's Settings for the servers that are theirs.
 */
export function useOwnedEnvironments<Environment extends { readonly environmentId: EnvironmentId }>(
  environments: ReadonlyArray<Environment>,
): ReadonlyArray<Environment> {
  const owned = useOwnedEnvironmentIds();
  return environments.filter((environment) => owned.has(environment.environmentId));
}
