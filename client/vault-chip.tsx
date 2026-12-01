import type { PluginHostProps } from "@getpaseo/plugin/client";
import { useComposer, useSettings } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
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
  const tone = !status
    ? theme.colors.foregroundMuted
    : status.locked
      ? theme.colors.statusDanger
      : theme.colors.statusSuccess;
  // Same shape as the other composer chips: outlined, colored dot, colored label.
  const styles = useMemo(
    () => ({
      chip: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: tone,
      },
      dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: tone },
      text: { color: tone, fontSize: 12, fontWeight: "600" as const },
    }),
    [tone],
  );

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}. Open Bitwarden.`}
        onPress={() => setOpen(true)}
        style={styles.chip}
      >
        <View style={styles.dot} />
        <Text style={styles.text}>{label}</Text>
      </Pressable>
      <Modal title="Bitwarden" open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <UnlockPanel theme={theme} />
        </Modal.Content>
      </Modal>
    </>
  );
}
