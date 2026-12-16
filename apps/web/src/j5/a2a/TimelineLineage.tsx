import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BotIcon } from "lucide-react";

import { TimelineSystemDivider } from "../../components/chat/TimelineSystemDivider";
import type { TimelineEntry } from "../../session-logic";
import { useParticipantIdentities } from "./ParticipantIdentitiesClient";
import { participantIdsForSpawnBrief, presentSpawnBrief, SpawnerIdentity } from "./SpawnBrief";
import { participantIdsForThreadA2ADelivery } from "./ThreadA2ARenderer";

/**
 * The participants a timeline names, read once for its rows, and a Peer Agent's "Spawned by"
 * divider in the slot upstream gives its parent-thread divider (FORK.md case 24).
 */
export function useJ5TimelineParticipants(input: {
  readonly environmentId: EnvironmentId;
  readonly timelineEntries: ReadonlyArray<TimelineEntry>;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const participantIds = input.timelineEntries.flatMap((entry) =>
    entry.kind === "message"
      ? [
          ...participantIdsForThreadA2ADelivery(entry.message),
          ...participantIdsForSpawnBrief(entry.message),
        ]
      : [],
  );
  const { labels: participantLabels, threads: participantThreads } = useParticipantIdentities(
    input.environmentId,
    participantIds,
  );
  // Spawned threads carry no parentThreadId (J5 keeps them top-level), so the spawner's brief,
  // always the first user message, is the lineage fact the header shows. With paged history the
  // divider appears once that first turn is loaded.
  const firstUserEntry = input.timelineEntries.find(
    (entry) => entry.kind === "message" && entry.message.role === "user",
  );
  const spawnBrief =
    firstUserEntry?.kind === "message" ? presentSpawnBrief(firstUserEntry.message) : null;
  const spawnerThreadId = spawnBrief?.spawnerThreadId ?? null;
  const spawnDivider =
    spawnBrief === null ? null : (
      <div className="messages-timeline-row-frame">
        <div className="chat-content-lane pt-1 sm:pt-2">
          <TimelineSystemDivider
            label={gt("Spawned by", {
              $context: "divider label; the spawning agent's name follows",
            })}
            detail={
              <SpawnerIdentity
                spawnedBy={spawnBrief.spawnedBy}
                participantLabels={participantLabels}
              />
            }
            icon={BotIcon}
            {...(spawnerThreadId === null
              ? {}
              : {
                  actionLabel: gt("Open spawner thread"),
                  onAction: () => input.onOpenThread(spawnerThreadId),
                })}
          />
        </div>
      </div>
    );
  return { participantLabels, participantThreads, spawnDivider };
}
