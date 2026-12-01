import type { z } from "zod";
import type { vaultSettings } from "./settings";

type Values = z.output<typeof vaultSettings.schema>;

/**
 * Defaults apply everywhere; a project entry adds to or replaces single keys for
 * that project. The allowlist stays global and caps both, so a project mapping
 * can never reach an item nobody allowed.
 */
export function effectiveMappings(
  values: Pick<Values, "envItems" | "gitCredentialItems" | "projectOverrides">,
  projectId: string | null | undefined,
): { envItems: Record<string, string>; gitCredentialItems: Record<string, string> } {
  const override = projectId ? values.projectOverrides[projectId] : undefined;
  return {
    envItems: { ...values.envItems, ...(override?.envItems ?? {}) },
    gitCredentialItems: { ...values.gitCredentialItems, ...(override?.gitCredentialItems ?? {}) },
  };
}
