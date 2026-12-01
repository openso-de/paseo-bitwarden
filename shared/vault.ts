import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const unlockRpc = defineRpc({
  name: "vault.unlock",
  input: z.object({ masterPassword: z.string().min(1) }),
  // Absent when unlockTtlMinutes is 0: the session lasts until Paseo restarts.
  output: z.object({ expiresAt: z.string().optional() }),
});

export const lockRpc = defineRpc({
  name: "vault.lock",
  input: z.object({}),
  output: z.object({ locked: z.literal(true) }),
});

export const statusRpc = defineRpc({
  name: "vault.status",
  input: z.object({}),
  output: z.object({
    locked: z.boolean(),
    expiresAt: z.string().optional(),
    user: z.string().optional(),
  }),
});

export const testRpc = defineRpc({
  name: "vault.test",
  input: z.object({}),
  output: z.object({ items: z.array(z.string()) }),
});

export const credentialStatusRpc = defineRpc({
  name: "vault.credentials.status",
  input: z.object({}),
  output: z.object({ configured: z.boolean() }),
});

export const setCredentialsRpc = defineRpc({
  name: "vault.credentials.set",
  input: z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1) }),
  output: z.object({ configured: z.boolean() }),
});

export const clearCredentialsRpc = defineRpc({
  name: "vault.credentials.clear",
  input: z.object({}),
  output: z.object({ configured: z.boolean() }),
});

export type VaultStatus = z.output<typeof statusRpc.output>;

/** Pushes the current status on subscribe and after every change. */
export const vaultStatusSubscription = defineSubscription({
  name: "vault.status.changed",
  input: z.object({}),
  event: statusRpc.output,
});
