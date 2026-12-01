import type { PluginHostProps } from "@getpaseo/plugin/client";
import { useComposer, useSettings } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { vaultSettings } from "../shared/settings";
import { useVaultStatus } from "./status";
import { UnlockPanel } from "./unlock-panel";

/**
 * Draft and New-workspace composers have no agent, so the composer pill cannot
 * reach them. This chip fills that gap and opens the unlock panel in a modal.
 */
export function VaultChip({ theme }: PluginHostProps) {
  const composer = useComposer();
  const settings = useSettings(vaultSettings);
  const status = useVaultStatus();
  const [open, setOpen] = useState(false);

  // Agent composers show the pill above the input instead.
  if (composer.context === "agent") return null;
  if (settings.status === "ready" && !settings.values.showPill) return null;

  const custom = settings.status === "ready" ? settings.values.pillLabel.trim() : "";
  const label = custom || (status?.locked === false ? "vault unlocked" : "vault locked");
  const color = !status
    ? theme.colors.foregroundMuted
    : status.locked
      ? theme.colors.statusDanger
      : theme.colors.statusSuccess;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}. Open Bitwarden.`}
        onPress={() => setOpen(true)}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}
      >
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      </Pressable>
      <Modal title="Bitwarden" open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <UnlockPanel theme={theme} />
        </Modal.Content>
      </Modal>
    </>
  );
}
