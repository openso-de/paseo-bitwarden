import type { PluginPopoverProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { UnlockPanel } from "./unlock-panel";

function UnlockPopover({ theme }: PluginPopoverProps) {
  return <UnlockPanel theme={theme} />;
}

export function BitwardenSidebarItem({ openPopover }: PluginSidebarItemProps) {
  return (
    <SidebarRow icon="Vault" label="Bitwarden" onPress={() => openPopover(UnlockPopover)} />
  );
}
