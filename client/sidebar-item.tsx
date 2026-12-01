import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { VaultStatusDot } from "./status";
import { UnlockPopover } from "./unlock-panel";

export function BitwardenSidebarItem({ openPopover, theme }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Vault"
      label="Bitwarden"
      trailing={<VaultStatusDot theme={theme} />}
      onPress={() => openPopover(UnlockPopover)}
    />
  );
}
