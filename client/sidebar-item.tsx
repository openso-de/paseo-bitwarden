import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { vaultSettings } from "../shared/settings";
import { VaultStatusDot } from "./status";
import { UnlockPopover } from "./unlock-panel";

export function BitwardenSidebarItem({ openPopover, theme }: PluginSidebarItemProps) {
  const settings = useSettings(vaultSettings);
  if (settings.status === "ready" && !settings.values.showSidebarItem) return null;
  return (
    <SidebarRow
      icon="Vault"
      label="Bitwarden"
      trailing={<VaultStatusDot theme={theme} />}
      onPress={() => openPopover(UnlockPopover)}
    />
  );
}
