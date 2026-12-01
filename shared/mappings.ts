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

/**
 * The items this plugin may touch at all: every item named in a mapping, global
 * or per project. `secret_get` and `secret_list` work on this set, so a mapping
 * is the only place an item has to be entered.
 */
export function allowedItemsOf(
  values: Pick<Values, "envItems" | "gitCredentialItems" | "projectOverrides">,
): string[] {
  const names = new Set<string>();
  const add = (map: Record<string, string>) => {
    for (const item of Object.values(map)) if (item) names.add(item);
  };
  add(values.envItems);
  add(values.gitCredentialItems);
  for (const override of Object.values(values.projectOverrides)) {
    add(override.envItems);
    add(override.gitCredentialItems);
  }
  return [...names].sort();
}
