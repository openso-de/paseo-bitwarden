import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createVault } from "./server/vault";
import { vaultSettings } from "./shared/settings";
import { lockRpc, statusRpc, testRpc, unlockRpc } from "./shared/vault";

export default function contribute(server: PluginServerContext) {
  const vault = createVault(server.registerSettings(vaultSettings));
  server.handle(unlockRpc, (input) => vault.unlock(input));
  server.handle(lockRpc, () => vault.lock());
  server.handle(statusRpc, () => vault.status());
  server.handle(testRpc, () => vault.test());
  return () => vault.dispose();
}
