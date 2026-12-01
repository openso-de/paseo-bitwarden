import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createSecretTools } from "./server/secrets";
import { createVault } from "./server/vault";
import { vaultSettings } from "./shared/settings";
import { lockRpc, statusRpc, testRpc, unlockRpc } from "./shared/vault";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(vaultSettings);
  const vault = createVault(settings);
  const tools = createSecretTools(settings, vault);

  server.handle(unlockRpc, (input) => vault.unlock(input));
  server.handle(lockRpc, () => vault.lock());
  server.handle(statusRpc, () => vault.status());
  server.handle(testRpc, () => vault.test());

  server.addHook("agent.open.before", async ({ request }) => ({
    ...request,
    tools: [...request.tools, ...tools],
  }));

  return async () => {
    await vault.dispose();
  };
}
