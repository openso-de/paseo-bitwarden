import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginPopoverProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { type VaultStatus, lockRpc, statusRpc, testRpc, unlockRpc } from "../shared/vault";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Unlock, lock, status, and the collection test. `compact` is for the sidebar
 * popover: only the password field, unlock, lock, and the status line, so the
 * sheet does not scroll.
 */
export function UnlockPanel({ theme, compact = false }: { theme: PluginTheme; compact?: boolean }) {
  const unlock = useRpc(unlockRpc);
  const lock = useRpc(lockRpc);
  const getStatus = useRpc(statusRpc);
  const test = useRpc(testRpc);

  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [items, setItems] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const passwordRef = useRef<SettingsInputHandle | null>(null);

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

  const sessionText = !status
    ? "Status unknown"
    : status.locked
      ? "Locked"
      : status.expiresAt
        ? `Unlocked as ${status.user ?? "the configured user"} until ${new Date(status.expiresAt).toLocaleTimeString()}`
        : `Unlocked as ${status.user ?? "the configured user"} until Paseo restarts`;
  const sessionStyle = status && !status.locked ? styles.success : styles.muted;

  return (
    <View style={styles.stack}>
      <SettingsCard>
        <SettingsInput
          ref={passwordRef}
          label="Master password"
          hint={compact ? undefined : "Only for this unlock. It is passed to the CLI through its environment and stored nowhere."}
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
        {compact ? null : (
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
        )}
      </SettingsCard>
      <Text style={sessionStyle}>{sessionText}</Text>
      {actionError ? <Text style={styles.danger}>{actionError}</Text> : null}
      {items
        ? items.length > 0
          ? items.map((name) => (
              <Text key={name} style={styles.body}>
                {name}
              </Text>
            ))
          : <Text style={styles.muted}>No items in this collection.</Text>
        : null}
    </View>
  );
}

/** Compact body for a sidebar row or a composer pill. */
export function UnlockPopover({ theme }: PluginPopoverProps) {
  return <UnlockPanel theme={theme} compact />;
}
