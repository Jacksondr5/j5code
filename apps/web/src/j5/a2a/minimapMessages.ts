import type { ChatMessage } from "../../types";
import { isSharedNote } from "@t3tools/client-runtime/j5/shared-conversation";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";

/**
 * Automated user-role messages (A2A deliveries, scheduled task fires, delegated-task completions,
 * restart continuations, system nudges) and a shared conversation's note would crowd the minimap
 * on long-running agent threads. A2A deliveries carry the sender's actor in createdBy; scheduled
 * task fires inherit the task creator's actor, so upstream's presentation tells them apart.
 */
export function isHumanAuthoredUserMessage(message: ChatMessage): boolean {
  if (message.role !== "user" || isSharedNote(message)) return false;
  if (message.createdBy !== undefined && message.createdBy !== "user") return false;
  return resolveUserMessagePresentation(message).attribution !== "automation";
}
