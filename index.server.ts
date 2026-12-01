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
    let mappedItems = 0;
    try {
      const values = await readValues(settings);
      mappedItems = Object.keys(values.envItems).length;
      return { ...next, env: await envSecrets(settings, values, request.env) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== "locked") {
        // A broken vault must not stop an agent from starting.
        console.error("Bitwarden secrets were not injected into the agent environment", message);
        return next;
      }
      // A locked vault is the normal case. Tell the human only when this agent
      // would have received keys, and only for sessions a person started.
      const started = request.reason === "create" || request.reason === "resume";
      if (mappedItems > 0 && started && !request.background && request.purpose !== "history") {
        try {
          // One key: Paseo drops repeats within a minute, including the
          // short-lived sessions it opens for titles and commit messages.
          const result = await server.notifications.send({
            title: "Bitwarden is locked",
            body: `"${request.title ?? "An agent"}" started without its vault environment variables. Unlock the vault, then start the agent again.`,
            key: "vault-locked",
            open: { type: "screen", screenId: "unlock" },
          });
          if (result.status !== "deduplicated") {
            console.log("Bitwarden unlock notification", result.status, request.reason, request.agentId.slice(0, 8));
          }
        } catch (notifyError) {
          console.error(
            "Bitwarden unlock notification failed",
            notifyError instanceof Error ? notifyError.message : String(notifyError),
          );
        }
      }
      return next;
    }
  });

  return async () => {
    await vault.dispose();
  };
}
