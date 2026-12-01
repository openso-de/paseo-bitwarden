import { defineAgentTool, type PluginSettings } from "@getpaseo/plugin/server";
import { appendFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { vaultSettings } from "../shared/settings";
import { ensureDataDir } from "./data";
import { removeIssuedFile, writeSecretFile } from "./files";
import { readValues, ready, runBw, sessionKey, type Vault } from "./vault";

type VaultSettings = PluginSettings<typeof vaultSettings.schema>;

interface Cipher {
  login?: { password?: string };
}

async function audit(agentId: string, item: string): Promise<void> {
  const file = path.join(await ensureDataDir(), "audit.jsonl");
  await appendFile(file, `${JSON.stringify({ time: new Date().toISOString(), agentId, item })}\n`, {
    mode: 0o600,
  });
}

async function readPassword(key: string, name: string): Promise<string> {
  const { stdout } = await runBw(["get", "item", name, "--raw"], { BW_SESSION: key }, 60_000);
  let item: Cipher;
  try {
    item = JSON.parse(stdout) as Cipher;
  } catch {
    throw new Error("bw_failed");
  }
  const password = item?.login?.password;
  if (typeof password !== "string" || password.length === 0) throw new Error("no_value");
  return password;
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
      const key = sessionKey();
      const values = await readValues(settings);
      if (!values.allowedItems.includes(name)) throw new Error("not_allowed");
      const value = await readPassword(key, name);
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
