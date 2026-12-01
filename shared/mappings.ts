import type { z } from "zod";
import type { vaultSettings } from "./settings";

type Values = z.output<typeof vaultSettings.schema>;

/**
 * Defaults apply everywhere; a workspace entry adds to or replaces single keys
 * for that workspace. The allowlist stays global and caps both, so a workspace
 * mapping can never reach an item nobody allowed.
 */
export function effectiveMappings(
  values: Pick<Values, "envItems" | "gitCredentialItems" | "workspaceOverrides">,
  workspaceId: string | null | undefined,
): { envItems: Record<string, string>; gitCredentialItems: Record<string, string> } {
  const override = workspaceId ? values.workspaceOverrides[workspaceId] : undefined;
  return {
    envItems: { ...values.envItems, ...(override?.envItems ?? {}) },
    gitCredentialItems: { ...values.gitCredentialItems, ...(override?.gitCredentialItems ?? {}) },
  };
}
