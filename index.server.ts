import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createSecretTools, envSecrets } from "./server/secrets";
import { createVault, readValues } from "./server/vault";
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

  server.addHook("agent.open.before", async ({ request }) => {
    const next = { ...request, tools: [...request.tools, ...tools] };
    try {
      const values = await readValues(settings);
      return { ...next, env: await envSecrets(settings, values, request.env) };
    } catch (error) {
      // A locked vault is the normal case when nobody unlocked; it must not stop
      // an agent from starting, and it is not worth a stack trace.
      const message = error instanceof Error ? error.message : String(error);
      if (message !== "locked") {
        console.error("Bitwarden secrets were not injected into the agent environment", message);
      }
      return next;
    }
  });

  return async () => {
    await vault.dispose();
  };
}
