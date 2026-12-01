import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useRpc, useSettings, useSubscription } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { vaultSettings } from "../shared/settings";
import { type VaultStatus, statusRpc, vaultStatusSubscription } from "../shared/vault";

const NO_INPUT = {};

/** Current lock state: fetched once, then pushed by the plugin on every change. */
export function useVaultStatus(): VaultStatus | null {
  const getStatus = useRpc(statusRpc);
  const [status, setStatus] = useState<VaultStatus | null>(null);

  useEffect(() => {
    void getStatus({}).then(setStatus, () => setStatus(null));
  }, [getStatus]);

  useSubscription(vaultStatusSubscription, NO_INPUT, (event) => setStatus(event));
  return status;
}

export function VaultStatusDot({ theme }: { theme: PluginTheme }) {
  const status = useVaultStatus();
  const color = !status
    ? theme.colors.foregroundMuted
    : status.locked
      ? theme.colors.statusDanger
      : theme.colors.statusSuccess;
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />;
}

/** Small status row in the composer track; pressing it opens the unlock screen. */
export function VaultStatusChip({
  theme,
  client,
}: {
  theme: PluginTheme;
  client: PluginClientContext;
}) {
  const status = useVaultStatus();
  const settings = useSettings(vaultSettings);
  if (settings.status === "ready" && !settings.values.showStatusChip) return null;
  const configured =
    settings.status === "ready" &&
    settings.values.serverUrl.trim() !== "" &&
    settings.values.email.trim() !== "";

  const label = !configured
    ? "Bitwarden not set up"
    : !status
      ? "Bitwarden"
      : status.locked
        ? "Bitwarden locked"
        : "Bitwarden unlocked";
  const color = !configured || !status
    ? theme.colors.foregroundMuted
    : status.locked
      ? theme.colors.statusDanger
      : theme.colors.statusSuccess;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. Open Bitwarden.`}
      onPress={() => client.openScreen({ screenId: "unlock" })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      </View>
    </Pressable>
  );
}
