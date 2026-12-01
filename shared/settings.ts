import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Non-secret configuration only. The master password and the session key are
 * never part of this document; the daemon stores it as plain JSON.
 */
export const vaultSettings = defineSettings({
  id: "vault",
  scope: "host",
  version: 1,
  schema: z.object({
    serverUrl: z.string().default(""),
    email: z.string().default(""),
    /** Log in with BW_CLIENTID/BW_CLIENTSECRET from the daemon environment. Unlock still needs the password. */
    useApiKeyLogin: z.boolean().default(false),
    collectionId: z.string().default(""),
    allowedItems: z.array(z.string()).default([]),
    /** Environment variable name -> item name. Set when an agent opens, only for allowed items. */
    envItems: z.record(z.string(), z.string()).default({}),
    /** Git host -> item name. The agent's git asks the plugin for these credentials. */
    gitCredentialItems: z.record(z.string(), z.string()).default({}),
    /** Project id -> extra or replaced mappings for agents in that project. */
    projectOverrides: z
      .record(
        z.string(),
        z.object({
          envItems: z.record(z.string(), z.string()).default({}),
          gitCredentialItems: z.record(z.string(), z.string()).default({}),
        }),
      )
      .default({}),
    /** 0 keeps the session until the plugin process stops or the vault is locked. */
    unlockTtlMinutes: z.number().int().min(0).default(30),
    /** Store the session key under the daemon home so a restart keeps the vault open. */
    rememberSession: z.boolean().default(false),
    fileTtlSeconds: z.number().int().min(1).default(300),
    showPill: z.boolean().default(true),
    showSidebarItem: z.boolean().default(true),
    /** Empty keeps the state in the label ("vault locked"); a value replaces both labels. */
    pillLabel: z.string().default(""),
  }),
});

export type VaultSettingsValues = z.output<typeof vaultSettings.schema>;
