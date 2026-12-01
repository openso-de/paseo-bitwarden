import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSwitch,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { type VaultSettingsValues, vaultSettings } from "../shared/settings";
import { type VaultStatus, lockRpc, statusRpc, testRpc, unlockRpc } from "../shared/vault";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Trim empty fields and keep both lifetimes at one minute or more. */
function clean(values: VaultSettingsValues): VaultSettingsValues {
  return {
    ...values,
    serverUrl: values.serverUrl.trim(),
    email: values.email.trim(),
    collectionId: values.collectionId.trim(),
    allowedItems: values.allowedItems.map((name) => name.trim()).filter(Boolean),
    unlockTtlMinutes: Math.max(1, Math.round(values.unlockTtlMinutes || 30)),
    fileTtlSeconds: Math.max(1, Math.round(values.fileTtlSeconds || 120)),
    materializeDir: values.materializeDir.trim() || "~/.cache/paseo-bitwarden",
  };
}

export function VaultSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(vaultSettings);
  const unlock = useRpc(unlockRpc);
  const lock = useRpc(lockRpc);
  const getStatus = useRpc(statusRpc);
  const test = useRpc(testRpc);

  const [draft, setDraft] = useState<VaultSettingsValues | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [items, setItems] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const passwordRef = useRef<SettingsInputHandle | null>(null);

  useEffect(() => {
    if (settings.status === "ready") setDraft((current) => current ?? settings.values);
  }, [settings]);

  useEffect(() => {
    void getStatus({}).then(setStatus, () => setStatus(null));
  }, [getStatus]);

  const styles = useMemo(
    () => ({
      body: { color: theme.colors.foreground, fontSize: 13, lineHeight: 19 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 },
      danger: { color: theme.colors.statusDanger, fontSize: 13, lineHeight: 19 },
      success: { color: theme.colors.statusSuccess, fontSize: 13, lineHeight: 19 },
      stack: { gap: 6 },
    }),
    [theme],
  );

  function update(patch: Partial<VaultSettingsValues>) {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  }

  async function save() {
    if (!draft || settings.status !== "ready") return;
    setSaveFailed(false);
    const saved = await settings.save(clean(draft), settings.revision);
    setSaveFailed(!saved);
  }

  async function refresh() {
    try {
      setStatus(await getStatus({}));
    } catch {
      setStatus(null);
    }
  }

  function act(task: () => Promise<void>) {
    setBusy(true);
    setActionError(null);
    void task()
      .catch((error: unknown) => setActionError(errorText(error)))
      .finally(() => setBusy(false));
  }

  function clearPassword() {
    setPassword("");
    passwordRef.current?.replaceText("");
  }

  const sessionText = status
    ? status.locked
      ? "Locked"
      : `Unlocked as ${status.user ?? "the configured user"} until ${new Date(status.expiresAt ?? 0).toLocaleTimeString()}`
    : "Status unknown";
  const sessionStyle = status && !status.locked ? styles.success : styles.muted;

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
          <SettingsInput
            label="Collection ID"
            hint="Only items of this collection are listed. Leave empty for the personal vault."
            initialValue={draft?.collectionId}
            onChangeText={(collectionId) => update({ collectionId })}
            disabled={!draft}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Access" info="These limits apply when the plugin hands out secrets.">
        <SettingsCard>
          <SettingsInput
            label="Allowed items"
            hint="Comma separated item names that may be handed out."
            placeholder="git-token, test-key"
            initialValue={draft?.allowedItems.join(", ")}
            onChangeText={(text) =>
              update({ allowedItems: text.split(",").map((name) => name.trim()).filter(Boolean) })
            }
            disabled={!draft}
          />
          <SettingsInput
            label="File lifetime (seconds)"
            hint="Delete a handed-out file after this many seconds."
            initialValue={String(draft?.fileTtlSeconds ?? "")}
            onChangeText={(text) => update({ fileTtlSeconds: Number(text) || 0 })}
            disabled={!draft}
          />
          <SettingsInput
            label="Directory for files"
            initialValue={draft?.materializeDir}
            onChangeText={(materializeDir) => update({ materializeDir })}
            disabled={!draft}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Session" info="The session key stays in daemon memory and is forgotten after the lifetime.">
        <SettingsCard>
          <SettingsInput
            label="Unlock lifetime (minutes)"
            hint="After this many minutes the session is locked again."
            initialValue={String(draft?.unlockTtlMinutes ?? "")}
            onChangeText={(text) => update({ unlockTtlMinutes: Number(text) || 0 })}
            disabled={!draft}
          />
          <SettingsSwitch
            label="Remember session"
            hint="Not in this release: the session is never written to disk yet."
            value={draft?.rememberSession ?? false}
            onValueChange={(rememberSession) => update({ rememberSession })}
            disabled
          />
        </SettingsCard>
        <SettingsAction
          label="Configuration"
          actionLabel={settings.saving ? "Saving..." : "Save"}
          hint={settings.saveError ?? (saveFailed ? "Save failed" : undefined)}
          onPress={() => void save()}
          disabled={!draft || settings.saving}
        />
      </SettingsSection>

      <SettingsSection title="Unlock" info="The master password goes to the CLI through its environment, never through an argument.">
        <SettingsCard>
          <SettingsInput
            ref={passwordRef}
            label="Master password"
            hint="Used for this unlock only. Stored nowhere."
            secureTextEntry
            onChangeText={setPassword}
          />
          <SettingsAction
            label="Session"
            actionLabel={busy ? "Working..." : "Unlock"}
            onPress={() =>
              act(async () => {
                await unlock({ masterPassword: password });
                clearPassword();
                setItems(null);
                await refresh();
              })
            }
            disabled={busy || password.length === 0}
          />
          <SettingsAction
            label="Lock now"
            actionLabel="Lock"
            onPress={() =>
              act(async () => {
                await lock({});
                clearPassword();
                setItems(null);
                await refresh();
              })
            }
            disabled={busy || (status?.locked ?? true)}
          />
          <SettingsAction
            label="Test the collection"
            actionLabel={busy ? "Working..." : "List items"}
            hint="Lists item names only, never values."
            onPress={() =>
              act(async () => {
                const result = await test({});
                setItems(result.items);
              })
            }
            disabled={busy || (status?.locked ?? true)}
          />
        </SettingsCard>
        <View style={styles.stack}>
          <Text style={sessionStyle}>{sessionText}</Text>
          {actionError ? <Text style={styles.danger}>{actionError}</Text> : null}
          {items
            ? items.length > 0
              ? items.map((name) => (
                  <Text key={name} style={styles.body}>
                    {name}
                  </Text>
                ))
              : items.length === 0
                ? <Text style={styles.muted}>No items in this collection.</Text>
                : null
            : null}
        </View>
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
