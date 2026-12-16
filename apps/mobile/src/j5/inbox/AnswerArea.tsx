import { useAtomValue } from "@effect/atom-react";
import { playbookDecision, type PresentedHumanInboxItem } from "@t3tools/client-runtime/j5/inbox";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { type StyleProp, type TextStyle, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { J5CompactButton } from "../components/J5CompactButton";
import { j5Sharing } from "../sharing/guestAccess";
import { AnswerAttachRow, AnswerPasteTarget } from "./AnswerAttachments";
import { useOwnerAskAction } from "./OwnerAskAction";

/**
 * An ask's answer box and actions, shared by the Inbox and the Captain's dock. While the answer or
 * the Owner action sends, that button shows a spinner and the rest ignore taps, all keeping their
 * look. Key it by the ask, so an Owner action's retry id never carries to the next one.
 */
export function AnswerArea(props: {
  readonly item: PresentedHumanInboxItem;
  readonly text: string;
  readonly onChangeText: (text: string) => void;
  readonly inputStyle: StyleProp<TextStyle>;
  readonly leading?: ReactNode;
  /** Who answered, for an ask that closed while the person had typed into it. */
  readonly closedText: string | null;
  /** This ask's answer is sending. */
  readonly sending: boolean;
  /** An answer is sending elsewhere on the same screen. */
  readonly busy: boolean;
  readonly canAnswer: boolean;
  readonly error?: string | null;
  readonly onAnswer: (decision?: string) => void;
  /** Below the actions; `held` while anything here sends, so it can ignore taps too. */
  readonly footer?: (held: boolean) => ReactNode;
  readonly onFocusChange?: (focused: boolean) => void;
}) {
  const gt = useGT();
  const { item } = props;
  const owner = useOwnerAskAction(item.environmentId, item);
  const ownerPending = owner?.pending === true;
  const held = props.busy || props.sending || ownerPending;
  const access = useAtomValue(j5Sharing.connectionAccess(item.environmentId));
  const decision = playbookDecision(item.exchangeId, access, props.text);
  const [choice, setChoice] = useState<"approve" | "decline">();
  if (decision === "owner-only" || (decision !== null && !props.canAnswer)) {
    return (
      <>
        <Text className="text-sm text-foreground-muted">
          {props.closedText ??
            (decision === "owner-only"
              ? gt("An environment Owner can answer this request.")
              : gt("This server is unavailable or this connection is read-only."))}
        </Text>
        {props.leading}
        {props.footer?.(held)}
      </>
    );
  }
  const readOnly = decision !== null && props.closedText !== null;
  const reason = gt("Optional reason for declining");
  return (
    <>
      <AnswerAttachRow
        target={item}
        disabled={!props.canAnswer || props.closedText !== null}
        held={held || readOnly}
      />
      <AnswerPasteTarget target={item} disabled={held || readOnly}>
        <TextInput
          accessibilityLabel={
            decision !== null
              ? reason
              : gt("Answer {intent}", {
                  intent: item.intent,
                  $context: "verb; intent is the agent's question in a few words",
                })
          }
          editable={!readOnly}
          multiline
          placeholder={
            decision !== null ? reason : gt("Type the answer exactly as it should be delivered")
          }
          value={props.text}
          onChangeText={props.onChangeText}
          onFocus={() => props.onFocusChange?.(true)}
          onBlur={() => props.onFocusChange?.(false)}
          style={props.inputStyle}
        />
      </AnswerPasteTarget>
      {props.error === undefined || props.error === null ? null : (
        <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
          {props.error}
        </Text>
      )}
      {owner === null || owner.unavailable === null || props.closedText !== null ? null : (
        <Text className="text-sm text-foreground-muted">{owner.unavailable}</Text>
      )}
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View pointerEvents={held ? "none" : "auto"}>{props.leading}</View>
        {props.closedText !== null ? (
          <Text className="text-sm text-foreground-muted">{props.closedText}</Text>
        ) : decision !== null ? (
          <View className="flex-row flex-wrap items-center gap-2">
            {(["decline", "approve"] as const).map((action) => (
              <J5CompactButton
                key={action}
                label={
                  action === "approve"
                    ? gt("Approve")
                    : gt("Decline", { $context: "verb, rejects the approval request" })
                }
                tone={action === "approve" ? "primary" : "secondary"}
                loading={props.sending && choice === action}
                inactive={held}
                onPress={() => {
                  setChoice(action);
                  props.onAnswer(decision[action]);
                }}
              />
            ))}
          </View>
        ) : (
          <View className="flex-row items-center gap-2">
            {owner?.buttons.map((button) => (
              <J5CompactButton
                key={button.key}
                label={button.label}
                loading={button.loading}
                inactive={props.busy || props.sending || (owner.pending && !button.loading)}
                disabled={!item.sourceReady || button.disabled}
                // What it does, which web shows on hover.
                accessibilityHint={button.detail}
                onPress={() => void button.run()}
              />
            ))}
            <J5CompactButton
              label={gt("Answer", { $context: "verb, sends the answer to the agent's question" })}
              tone="primary"
              loading={props.sending}
              inactive={props.busy || ownerPending}
              disabled={!props.canAnswer || props.text.length === 0}
              accessibilityHint={
                props.canAnswer
                  ? undefined
                  : gt("This server is unavailable or this connection is read-only.")
              }
              onPress={() => props.onAnswer()}
            />
          </View>
        )}
      </View>
      {props.footer?.(held)}
    </>
  );
}
