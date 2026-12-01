import type { PaseoApi } from "@getpaseo/client";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { clearCredentials, readCredentials, writeCredentials } from "./server/credentials";
import { startGitHelper } from "./server/helper";
import { createSecretTools, envSecrets } from "./server/secrets";
import { effectiveMappings } from "./shared/mappings";
import { createVault, isLocked, readValues } from "./server/vault";
import { vaultSettings } from "./shared/settings";
import {
  clearCredentialsRpc,
  credentialStatusRpc,
  lockRpc,
  setCredentialsRpc,
  statusRpc,
  testRpc,
  unlockRpc,
  vaultStatusSubscription,
} from "./shared/vault";

/** Workspace -> project, for the per-project mappings. */
async function projectOf(paseo: PaseoApi, workspaceId: string): Promise<string | null> {
  try {
    const { entries } = await paseo.workspaces.list();
    return entries.find((workspace) => workspace.id === workspaceId)?.projectId ?? null;
  } catch {
    return null;
  }
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(vaultSettings);
  const vault = createVault(settings);
  const tools = createSecretTools(settings, vault);

  server.handle(unlockRpc, (input) => vault.unlock(input));
  server.handle(lockRpc, () => vault.lock());
  server.handle(statusRpc, () => vault.status());
  server.handle(testRpc, () => vault.test());
  server.handle(credentialStatusRpc, async () => ({ configured: (await readCredentials()) !== null }));
  server.handle(setCredentialsRpc, async ({ clientId, clientSecret }) => {
    await writeCredentials({ clientId, clientSecret });
    return { configured: true };
  });
  server.handle(clearCredentialsRpc, async () => {
    await clearCredentials();
    return { configured: false };
  });
  // Not async: a settled promise would close the subscription after the first push.
  server.handle(vaultStatusSubscription, (_input, { push, signal }) => {
    void vault.status().then(
      (status) => push(status),
      () => undefined,
    );
    const unsubscribe = vault.onStatusChange((status) => {
      void push(status);
    });
    signal.addEventListener("abort", unsubscribe, { once: true });
  });

  // A port conflict or a missing token file must not stop the plugin.
  const helper = startGitHelper(settings).catch((error: unknown) => {
    console.error(
      "Bitwarden git helper is unavailable",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  });

  async function tellAboutLock(title: string | null, agentId: string, reason: string, background: boolean, purpose: string) {
    if (reason !== "create" && reason !== "resume") return;
    if (background || purpose === "history") return;
    try {
      // One key: Paseo drops repeats within a minute, including the short-lived
      // sessions it opens for titles and commit messages.
      const result = await server.notifications.send({
        title: "Bitwarden is locked",
        body: `"${title ?? "An agent"}" started without its vault credentials. Unlock the vault, then start the agent again.`,
        key: "vault-locked",
        open: { type: "screen", screenId: "unlock" },
      });
      if (result.status !== "deduplicated") {
        console.log("Bitwarden unlock notification", result.status, reason, agentId.slice(0, 8));
      }
    } catch (error) {
      console.error(
        "Bitwarden unlock notification failed",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    const next = { ...request, tools: [...request.tools, ...tools] };
    try {
      const values = await readValues(settings);
      // Overrides are keyed by project, so a worktree workspace inherits its repository's entry.
      const projectId =
        Object.keys(values.projectOverrides).length > 0 && request.workspaceId
          ? await projectOf(paseo, request.workspaceId)
          : null;
      const mappings = effectiveMappings(values, projectId);
      const gitMapped = Object.keys(mappings.gitCredentialItems).length > 0;
      const needsVault = Object.keys(mappings.envItems).length > 0 || gitMapped;
      if (needsVault && isLocked()) {
        await tellAboutLock(request.title, request.agentId, request.reason, request.background, request.purpose);
        return next;
      }
      let env: Record<string, string> = await envSecrets(
        settings,
        mappings.envItems,
        values.allowedItems,
        request.env,
      );
      const git = await helper;
      if (git && gitMapped && env.GIT_CONFIG_COUNT === undefined) {
        // git reads this from the environment; no image change and no .gitconfig edit.
        env = {
          ...env,
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "credential.helper",
          GIT_CONFIG_VALUE_0: git.scriptPath,
          // The helper asks for the mapping that applies to this agent's project.
          ...(projectId ? { PASEO_BITWARDEN_PROJECT: projectId } : {}),
        };
      }
      return { ...next, env };
    } catch (error) {
      console.error(
        "Bitwarden secrets were not injected into the agent environment",
        error instanceof Error ? error.message : String(error),
      );
      return next;
    }
  });

  return async () => {
    const git = await helper;
    await git?.stop();
    await vault.dispose();
  };
}
