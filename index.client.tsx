import type { PluginClientContext } from "@getpaseo/plugin/client";
import { BitwardenSidebarItem } from "./client/sidebar-item";
import { VaultSettingsScreen } from "./client/settings";
import { VaultStatusChip } from "./client/status";
import { UnlockScreen } from "./client/unlock-screen";

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "unlock", title: "Bitwarden", Component: UnlockScreen });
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
  client.addComposerItem({
    id: "vault-status",
    Component: ({ theme }) => <VaultStatusChip theme={theme} client={client} />,
  });
  client.addCommandCenterItem({
    id: "unlock",
    title: "Bitwarden: unlock vault",
    icon: "Vault",
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: "unlock" });
    },
  });
  return () => {};
}
