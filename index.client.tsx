import type { PluginClientContext } from "@getpaseo/plugin/client";
import { BitwardenSidebarItem } from "./client/sidebar-item";
import { VaultSettingsScreen } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({
    id: "settings",
    title: "Bitwarden secrets",
    icon: "Vault",
    Component: VaultSettingsScreen,
  });
  client.addSidebarFooterItem({
    id: "unlock",
    title: "Bitwarden",
    Component: BitwardenSidebarItem,
  });
  client.addCommandCenterItem({
    id: "unlock",
    title: "Bitwarden: unlock vault",
    icon: "Vault",
    context: "global",
    onSelect({ openSettings }) {
      openSettings("settings");
    },
  });
  return () => {};
}
