import { defineAgentTool, type PluginSettings } from "@getpaseo/plugin/server";
import { appendFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { vaultSettings } from "../shared/settings";
import { ensureDataDir } from "./data";
import { removeIssuedFile, writeSecretFile } from "./files";
import { assertUnlocked, readPasswords, readValues, ready, type Vault } from "./vault";

type VaultSettings = PluginSettings<typeof vaultSettings.schema>;
type Values = z.output<typeof vaultSettings.schema>;

async function audit(agentId: string, item: string): Promise<void> {
  const file = path.join(await ensureDataDir(), "audit.jsonl");
  await appendFile(file, `${JSON.stringify({ time: new Date().toISOString(), agentId, item })}\n`, {
    mode: 0o600,
  });
}

/**
 * Environment variables for a starting agent. Only items on the allowlist are
 * read, and only from the configured collection. A locked vault yields none:
 * the agent starts without the variables and the tools report `locked`.
 */
export async function envSecrets(
  settings: VaultSettings,
  values: Values,
  base: Record<string, string>,
): Promise<Record<string, string>> {
  const pairs = Object.entries(values.envItems).filter(([, item]) => values.allowedItems.includes(item));
  if (pairs.length === 0) return base;
  assertUnlocked();
  const passwords = await readPasswords(settings, pairs.map(([, item]) => item));
  const injected: Record<string, string> = {};
  for (const [name, item] of pairs) {
    const value = passwords.get(item);
    if (value) injected[name] = value;
  }
  return { ...base, ...injected };
}

export function createSecretTools(settings: VaultSettings, vault: Vault) {
  const get = defineAgentTool({
    name: "secret_get",
    title: "Get a secret",
    description:
      "Write the named secret to a short-lived file and return its path. Only item names on the plugin allowlist work. The value is never returned in the tool result.",
    input: z.object({ name: z.string().min(1).describe("Item name from the plugin allowlist") }),
    async execute({ name }, { agent }) {
      await ready();
      assertUnlocked();
      const values = await readValues(settings);
      if (!values.allowedItems.includes(name)) throw new Error("not_allowed");
      const passwords = await readPasswords(settings, [name]);
      if (!passwords.has(name)) throw new Error("not_found");
      const value = passwords.get(name);
      if (!value) throw new Error("no_value");
      const issued = await writeSecretFile(values.materializeDir, name, value, values.fileTtlSeconds);
      try {
        await audit(agent.id, name);
      } catch {
        await removeIssuedFile(issued.path);
        throw new Error("audit_failed");
      }
      return {
        text: `Secret "${name}" is in ${issued.path} until ${issued.expiresAt}. Read it from the file.`,
        structuredContent: issued,
      };
    },
  });

  const list = defineAgentTool({
    name: "secret_list",
    title: "List allowed secrets",
    description: "List the item names this plugin may hand out. Names only, never values.",
    input: z.object({}),
    async execute() {
      const values = await readValues(settings);
      return {
        text: values.allowedItems.length > 0 ? values.allowedItems.join("\n") : "The allowlist is empty.",
        structuredContent: { names: values.allowedItems },
      };
    },
  });

  const lock = defineAgentTool({
    name: "secret_lock",
    title: "Lock the vault",
    description: "Lock the vault session and delete every file this plugin handed out.",
    input: z.object({}),
    async execute() {
      await vault.lock();
      return { text: "Vault locked.", structuredContent: { locked: true } };
    },
  });

  return [get, list, lock];
}
