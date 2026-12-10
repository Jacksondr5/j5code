import type { ReactNode } from "react";
import { View } from "react-native";

/** Upstream's box around a door J5 offers only to someone whose level allows it (FORK.md case 90). */
export function StartDoor(props: {
  readonly shown: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return props.shown ? <View className={props.className}>{props.children}</View> : null;
}
