import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { View } from "react-native";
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
