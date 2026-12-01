import type { PluginClientContext } from "@getpaseo/plugin/client";
import { VaultSettingsScreen } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({
    id: "settings",
    title: "Bitwarden secrets",
    icon: "Vault",
    Component: VaultSettingsScreen,
  });
  return () => {};
}
