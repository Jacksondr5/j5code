import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";

import { readThreadShell } from "../../state/entities";

/** The Artifacts page's search for the thread a path shows: that thread's project, else none. */
function artifactsSearchForPath(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length !== 2 || segments[0] === "settings") return {};
  const thread = readThreadShell({
    environmentId: decodeURIComponent(segments[0]!) as EnvironmentId,
    threadId: decodeURIComponent(segments[1]!) as ThreadId,
  });
  return thread === null
    ? {}
    : { environmentId: thread.environmentId, projectId: thread.projectId };
}

/** Reads the open thread when the Artifacts link is followed, so its holder never re-renders for it. */
export function useArtifactsSearch() {
  const router = useRouter();
  return () => artifactsSearchForPath(router.state.location.pathname);
}
