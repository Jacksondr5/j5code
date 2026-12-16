import { useGT } from "gt-react-native";
import { useState, type ComponentProps } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ThreadMcpApp } from "../../features/threads/McpAppWebView";
import { useMcpAppDisplay } from "./mcpAppDisplay";

type McpAppProps = ComponentProps<typeof ThreadMcpApp>;

// The opened app sits beneath a rule: 6px margin, a 1px border and 12px padding.
const RULE_INSET = 19;
const ROW_BOTTOM_MARGIN = 8;

export function J5McpAppRow(props: McpAppProps) {
  const display = useMcpAppDisplay();
  // Off filters the feed, but a row already in the list can render once more before it drops.
  if (display === "off") return null;
  return display === "collapsed" ? <CollapsedMcpApp {...props} /> : <ThreadMcpApp {...props} />;
}

/** J5's notice-line look. The app's WebView mounts only while the line is open. */
function CollapsedMcpApp(props: McpAppProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    // Upstream's frame carries its own bottom margin, so the closed line matches it.
    <View className="items-start gap-1" style={{ marginBottom: open ? 0 : ROW_BOTTOM_MARGIN }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={6}
        className="max-w-[85%] flex-row items-center gap-1.5 py-0.5"
        onPress={() => setOpen((value) => !value)}
      >
        <SymbolView
          name="square.grid.2x2"
          size={13}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
        <Text numberOfLines={1} className="min-w-0 shrink text-xs text-foreground-muted">
          {gt("{server} app", { server: props.app.server })}
        </Text>
        <Text numberOfLines={1} className="min-w-0 shrink text-xs text-foreground-muted opacity-70">
          {props.app.tool}
        </Text>
        <SymbolView
          name={open ? "chevron.up" : "chevron.down"}
          size={11}
          tintColorClassName="accent-chevron"
          type="monochrome"
        />
      </Pressable>
      {open ? (
        <View className="ml-[6px] self-stretch border-l border-border pl-[12px]">
          <ThreadMcpApp {...props} width={Math.max(0, props.width - RULE_INSET)} />
        </View>
      ) : null}
    </View>
  );
}
