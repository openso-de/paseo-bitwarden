import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { usePaseo, useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text } from "react-native";
import { type VaultSettingsValues, vaultSettings } from "../shared/settings";
import { MappingEditor } from "./mapping-editor";
import { clearCredentialsRpc, credentialStatusRpc, setCredentialsRpc } from "../shared/vault";
import { UnlockPanel } from "./unlock-panel";

/** Trim empty fields, keep the file lifetime at one second or more, 0 means no session limit. */
function clean(values: VaultSettingsValues): VaultSettingsValues {
  const ttl = Number.isFinite(values.unlockTtlMinutes) ? Math.round(values.unlockTtlMinutes) : 30;
  return {
    ...values,
    serverUrl: values.serverUrl.trim(),
    email: values.email.trim(),
    collectionId: values.collectionId.trim(),
    allowedItems: values.allowedItems.map((name) => name.trim()).filter(Boolean),
    unlockTtlMinutes: Math.max(0, ttl),
    fileTtlSeconds: Math.max(1, Math.round(values.fileTtlSeconds || 300)),
    projectOverrides: Object.fromEntries(
      Object.entries(values.projectOverrides)
        .map(
          ([id, override]) =>
            [
              id,
              {
                envItems: override.envItems ?? {},
                gitCredentialItems: override.gitCredentialItems ?? {},
              },
            ] as const,
        )
        .filter(
          ([, override]) =>
            Object.keys(override.envItems).length + Object.keys(override.gitCredentialItems).length > 0,
        ),
    ),
  };
}

export function VaultSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(vaultSettings);
  const credentialStatus = useRpc(credentialStatusRpc);
  const setCredentials = useRpc(setCredentialsRpc);
  const clearCredentials = useRpc(clearCredentialsRpc);
  const [draft, setDraft] = useState<VaultSettingsValues | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [credentialsStored, setCredentialsStored] = useState<boolean | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [credentialError, setCredentialError] = useState<string | null>(null);
  const paseo = usePaseo();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [scope, setScope] = useState("");
  const clientIdRef = useRef<SettingsInputHandle | null>(null);
  const clientSecretRef = useRef<SettingsInputHandle | null>(null);
  const revisionRef = useRef<string | null>(null);
  const pendingRef = useRef<VaultSettingsValues | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void paseo.projects.list().then(
      (result) =>
        setProjects(
          result.projects
            // Only repositories: Paseo's ad-hoc chat project has no repo to scope to.
            .filter((project) => project.projectKind === "git")
            .map((project) => ({ id: project.projectId, name: project.projectDisplayName }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      () => setProjects([]),
    );
  }, [paseo]);

  useEffect(() => {
    void credentialStatus({}).then(
      (result) => setCredentialsStored(result.configured),
      () => setCredentialsStored(null),
    );
  }, [credentialStatus]);

  function runCredentialTask(task: () => Promise<void>) {
    setCredentialBusy(true);
    setCredentialError(null);
    void task()
      .catch((error: unknown) => setCredentialError(error instanceof Error ? error.message : String(error)))
      .finally(() => setCredentialBusy(false));
  }

  useEffect(() => {
    if (settings.status === "ready") {
      revisionRef.current = settings.revision;
      setDraft((current) => current ?? settings.values);
    }
  }, [settings]);

  // Every change saves itself; the draft is pushed after a short idle.
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      const values = pendingRef.current;
      const revision = revisionRef.current;
      pendingRef.current = null;
      if (values && revision) void settings.save(clean(values), revision);
    };
  }, [settings]);

  const styles = useMemo(
    () => ({
      muted: { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 },
      warn: { color: theme.colors.statusWarning, fontSize: 13, lineHeight: 19 },
    }),
    [theme],
  );

  // A mapping to an item outside the allowlist is skipped at runtime; say so here.
  const allowed = new Set(draft?.allowedItems ?? []);
  const unlisted = [
    ...new Set([
      ...Object.values(draft?.envItems ?? {}),
      ...Object.values(draft?.gitCredentialItems ?? {}),
      ...Object.values(draft?.projectOverrides ?? {}).flatMap((override) => [
        ...Object.values(override.envItems ?? {}),
        ...Object.values(override.gitCredentialItems ?? {}),
      ]),
    ]),
  ].filter((item) => !allowed.has(item));

  if (!draft) {
    return (
      <Text style={styles.muted}>
        {settings.status === "invalid"
          ? `Settings are invalid: ${settings.error}`
          : settings.status === "error"
            ? `Could not read settings: ${settings.error}`
            : "Loading settings..."}
      </Text>
    );
  }

  function persistLater(next: VaultSettingsValues) {
    pendingRef.current = next;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      const values = pendingRef.current;
      const revision = revisionRef.current;
      pendingRef.current = null;
      if (!values || !revision) return;
      setSaveFailed(false);
      void settings.save(clean(values), revision).then((saved) => setSaveFailed(!saved));
    }, 700);
  }

  function update(patch: Partial<VaultSettingsValues>) {
    if (!draft) return;
    const next = { ...draft, ...patch };
    setDraft(next);
    persistLater(next);
  }

  function setMapping(which: "envItems" | "gitCredentialItems", next: Record<string, string>) {
    if (!draft) return;
    const updated = scope
      ? {
          ...draft,
          projectOverrides: {
            ...draft.projectOverrides,
            [scope]: {
              ...(draft.projectOverrides[scope] ?? { envItems: {}, gitCredentialItems: {} }),
              [which]: next,
            },
          },
        }
      : { ...draft, [which]: next };
    setDraft(updated);
    persistLater(updated);
  }

  return (
    <>
      <SettingsSection
        title="Vaultwarden"
        info="The server, the user, and the one collection this plugin may read."
      >
        <SettingsCard>
          <SettingsInput
            label="Server URL"
            hint="Base URL of the Vaultwarden instance. HTTPS is required by the Bitwarden CLI."
            placeholder="https://vault.example.com"
            initialValue={draft?.serverUrl}
            onChangeText={(serverUrl) => update({ serverUrl })}
            disabled={!draft}
          />
          <SettingsInput
            label="Email"
            placeholder="vault@example.com"
            initialValue={draft?.email}
            onChangeText={(email) => update({ email })}
            disabled={!draft}
          />
          <SettingsSwitch
            label="Log in with an API key"
            hint="Skips two-step login with a stored API key or BW_CLIENTID/BW_CLIENTSECRET from the environment. The master password is still needed to unlock."
            value={draft?.useApiKeyLogin ?? false}
            onValueChange={(useApiKeyLogin) => update({ useApiKeyLogin })}
            disabled={!draft}
          />
          {draft?.useApiKeyLogin ? (
            <>
              <SettingsInput
                ref={clientIdRef}
                label="API client ID"
                hint="Vaultwarden: Settings → Security → API Key. Stored as a 0600 file, never in this document."
                placeholder="user.00000000-0000-0000-0000-000000000000"
                onChangeText={setClientId}
              />
              <SettingsInput
                ref={clientSecretRef}
                label="API client secret"
                secureTextEntry
                onChangeText={setClientSecret}
              />
              <SettingsAction
                label={credentialsStored ? "API key stored" : "No API key stored"}
                actionLabel={credentialBusy ? "Saving..." : "Save API key"}
                hint={
                  credentialError ??
                  (credentialsStored
                    ? "Replace it by entering a new pair."
                    : "The environment wins when BW_CLIENTID and BW_CLIENTSECRET are set.")
                }
                onPress={() =>
                  runCredentialTask(async () => {
                    await setCredentials({ clientId, clientSecret });
                    setClientId("");
                    setClientSecret("");
                    clientIdRef.current?.replaceText("");
                    clientSecretRef.current?.replaceText("");
                    setCredentialsStored(true);
                  })
                }
                disabled={credentialBusy || clientId.length === 0 || clientSecret.length === 0}
              />
              {credentialsStored ? (
                <SettingsAction
                  label="Remove the stored key"
                  actionLabel="Remove"
                  onPress={() =>
                    runCredentialTask(async () => {
                      await clearCredentials({});
                      setCredentialsStored(false);
                    })
                  }
                  disabled={credentialBusy}
                />
              ) : null}
            </>
          ) : null}
          <SettingsInput
            label="Collection ID"
            hint="Only items of this collection are listed. Leave empty for the personal vault."
            initialValue={draft?.collectionId}
            onChangeText={(collectionId) => update({ collectionId })}
            disabled={!draft}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Access" info="Items on the allowlist can be handed out as short-lived 0600 files. Everything else is refused before the CLI runs.">
        <SettingsCard>
          <SettingsInput
            label="Allowed items"
            hint="Comma separated item names that may be handed out or injected as environment variables. The mappings below can never reach anything outside this list."
            placeholder="git-token, test-key"
            initialValue={draft?.allowedItems.join(", ")}
            onChangeText={(text) =>
              update({ allowedItems: text.split(",").map((name) => name.trim()).filter(Boolean) })
            }
          />
          <SettingsInput
            label="File lifetime (seconds)"
            hint="The value sits as plaintext on disk for this many seconds, then the file is deleted. Locking deletes it too."
            initialValue={String(draft?.fileTtlSeconds ?? "")}
            onChangeText={(text) => update({ fileTtlSeconds: Number(text) || 0 })}
          />
        </SettingsCard>
        <SettingsSelect
          label="Mappings for"
          hint="All projects edits the defaults. A project adds to them or replaces single names for agents in that project."
          value={scope}
          options={[{ label: "All projects", value: "" }, ...projects.map((project) => ({ label: project.name, value: project.id }))]}
          onValueChange={setScope}
        />
        {unlisted.length > 0 ? (
          <Text style={styles.warn}>
            Not on the allowlist, skipped at runtime: {unlisted.join(", ")}
          </Text>
        ) : null}
      </SettingsSection>

      <SettingsSection
        title={scope ? "Environment variables (project)" : "Environment variables"}
        info="Set when an agent starts; only allowed items count."
      >
        <SettingsCard>
          <MappingEditor
            key={`env-${scope}`}
            theme={theme}
            value={scope ? (draft.projectOverrides[scope]?.envItems ?? {}) : draft.envItems}
            onChange={(next) => setMapping("envItems", next)}
            keyPlaceholder="DEEPSEEK_API_KEY"
            valuePlaceholder="pi-deepseek"
            addLabel="No variables yet"
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={scope ? "Git hosts (project)" : "Git hosts"}
        info="Agents get a git credential helper for these hosts."
      >
        <SettingsCard>
          <MappingEditor
            key={`git-${scope}`}
            theme={theme}
            value={scope ? (draft.projectOverrides[scope]?.gitCredentialItems ?? {}) : draft.gitCredentialItems}
            onChange={(next) => setMapping("gitCredentialItems", next)}
            keyPlaceholder="git.example.com"
            valuePlaceholder="git-token"
            addLabel="No hosts yet"
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Session"
        info="The session key stays in daemon memory. With Remember the unlock it is also written as a 0600 file under the daemon home, so a restart comes back unlocked."
      >
        <SettingsCard>
          <SettingsInput
            label="Unlock lifetime (minutes)"
            hint="0 keeps the session until Paseo restarts or you lock it. 30 is the default."
            placeholder="30"
            initialValue={String(draft?.unlockTtlMinutes ?? "")}
            onChangeText={(text) => update({ unlockTtlMinutes: Number(text) })}
            disabled={!draft}
          />
          <SettingsSwitch
            label="Remember the unlock"
            hint="Stores the session key on disk. Only use this on a machine that only runs Paseo, and only with a Vaultwarden user that holds nothing else."
            value={draft?.rememberSession ?? false}
            onValueChange={(rememberSession) => update({ rememberSession })}
            disabled={!draft}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Interface" info="Where the plugin shows its state.">
        <SettingsCard>
          <SettingsSwitch
            label="Pill above the composer"
            hint="A colored dot and the vault state, next to the other plugin chips."
            value={draft?.showPill ?? true}
            onValueChange={(showPill) => update({ showPill })}
            disabled={!draft}
          />
          <SettingsSwitch
            label="Bitwarden row in the sidebar"
            hint="The footer row with the status dot and the unlock popover."
            value={draft?.showSidebarItem ?? true}
            onValueChange={(showSidebarItem) => update({ showSidebarItem })}
            disabled={!draft}
          />
          <SettingsInput
            label="Pill label"
            hint="Empty shows 'vault locked' and 'vault unlocked'. A value replaces both, the dot still shows the state."
            placeholder="vault"
            initialValue={draft?.pillLabel}
            onChangeText={(pillLabel) => update({ pillLabel })}
            disabled={!draft}
          />
        </SettingsCard>
        {saveFailed ? (
          <Text style={styles.warn}>{settings.saveError ?? "Could not save the last change."}</Text>
        ) : null}
      </SettingsSection>

      <SettingsSection
        title="Unlock"
        info="The master password goes to the CLI through its environment, never through an argument."
      >
        <UnlockPanel theme={theme} />
      </SettingsSection>

      <SettingsSection title="Limits">
        <Text style={styles.muted}>
          After an unlock, anything in the vault that this Vaultwarden user can see is readable with the session key.
          The collection and the item allowlist narrow what this plugin hands out; they do not protect the vault from
          the agent process itself.
        </Text>
      </SettingsSection>
    </>
  );
}
