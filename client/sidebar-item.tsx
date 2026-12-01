import type { PluginPopoverProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { VaultStatusDot } from "./status";
import { UnlockPanel } from "./unlock-panel";

function UnlockPopover({ theme }: PluginPopoverProps) {
  return <UnlockPanel theme={theme} compact />;
}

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
