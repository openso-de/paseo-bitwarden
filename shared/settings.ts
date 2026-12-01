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
    collectionId: z.string().default(""),
    allowedItems: z.array(z.string()).default([]),
    unlockTtlMinutes: z.number().int().min(1).default(30),
    rememberSession: z.boolean().default(false),
    fileTtlSeconds: z.number().int().min(1).default(120),
    materializeDir: z.string().default("~/.cache/paseo-bitwarden"),
  }),
});

export type VaultSettingsValues = z.output<typeof vaultSettings.schema>;
