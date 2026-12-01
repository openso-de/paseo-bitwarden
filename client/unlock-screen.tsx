import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useMemo } from "react";
import { View } from "react-native";
import { UnlockPanel } from "./unlock-panel";

/** Standalone surface, so a notification can open the unlock form directly. */
export function UnlockScreen({ theme, layout }: PluginScreenProps) {
  const style = useMemo(
    () => ({
      flex: 1,
      padding: layout.compact ? 16 : 24,
      gap: 12,
      backgroundColor: theme.colors.surface0,
    }),
    [theme, layout],
  );
  return (
    <View style={style}>
      <UnlockPanel theme={theme} />
    </View>
  );
}
