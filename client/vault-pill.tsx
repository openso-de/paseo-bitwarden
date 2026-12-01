import { settingsRpc } from "@getpaseo/plugin";
import type {
  PluginButtonContentProps,
  PluginButtonIconProps,
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { View } from "react-native";
import { vaultSettings } from "../shared/settings";
import { type VaultStatus, vaultStatusSubscription } from "../shared/vault";
import { UnlockPanel } from "./unlock-panel";

const NO_INPUT = {};
/** How often the pill re-reads its label and visibility from the settings. */
const TICK_MS = 20_000;

interface PillSettings {
  show: boolean;
  label: string;
}

interface Pill {
  workspaceId: string;
  registration: PluginButtonRegistration;
}

/** The subset of the agent snapshot a pill needs. */
interface PillAgent {
  id: string;
  workspaceId?: string | null;
  background?: boolean;
}

/** Colored dot for the pill icon; rebuilt when the state changes. */
function makeDot(locked: boolean) {
  return function LockDot({ theme }: PluginButtonIconProps) {
    return (
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: locked ? theme.colors.statusDanger : theme.colors.statusSuccess,
        }}
      />
    );
  };
}

/** Pill sheet body; the button content contract has no navigation. */
function PillContent({ theme }: PluginButtonContentProps) {
  return <UnlockPanel theme={theme} compact />;
}

function text(locked: boolean, custom: string): { label: string; title: string } {
  // The label names what is locked: a bare "locked" next to other chips reads as nothing.
  return {
    label: custom || (locked ? "vault locked" : "vault unlocked"),
    title: locked ? "Bitwarden vault locked. Open to unlock." : "Bitwarden vault unlocked. Open to lock.",
  };
}

/**
 * A pill above the composer of every agent, next to the other plugin chips.
 * Pressing it opens the unlock panel; the dot and the label follow the live
 * vault status from the plugin subscription.
 */
export function contributeVaultPill(client: PluginClientContext): () => void {
  const pills = new Map<string, Pill>();
  const lifetime = new AbortController();
  let stopped = false;
  let status: VaultStatus = { locked: true };
  let pillSettings: PillSettings = { show: true, label: "" };

  const apply = () => {
    const { label, title } = text(status.locked, pillSettings.label);
    for (const pill of pills.values()) {
      pill.registration.update({
        visible: pillSettings.show,
        icon: makeDot(status.locked),
        label,
        title,
      });
    }
  };

  async function readPillSettings(): Promise<void> {
    try {
      const result = await client.rpc(settingsRpc(vaultSettings.id).read, {});
      if (result.status !== "ready") return;
      const parsed = vaultSettings.schema.safeParse(result.values);
      if (!parsed.success) return;
      pillSettings = { show: parsed.data.showPill, label: parsed.data.pillLabel.trim() };
    } catch {
      // Keep the last known settings.
    }
  }

  const remove = (agentId: string) => {
    pills.get(agentId)?.registration.remove();
    pills.delete(agentId);
  };

  const register = (agent: PillAgent) => {
    if (stopped) return;
    const workspaceId = agent.workspaceId;
    if (!workspaceId || agent.background) {
      remove(agent.id);
      return;
    }
    const current = pills.get(agent.id);
    if (current && current.workspaceId === workspaceId) return;
    current?.registration.remove();

    const { label, title } = text(status.locked, pillSettings.label);
    pills.set(agent.id, {
      workspaceId,
      registration: client.addComposerPill({
        id: "vault",
        workspaceId,
        agentId: agent.id,
        button: {
          title,
          icon: makeDot(status.locked),
          label,
          visible: pillSettings.show,
          behavior: { kind: "popover", Content: PillContent },
        },
      }),
    });
  };

  const handle = client.subscribe(vaultStatusSubscription, NO_INPUT, (event) => {
    status = event;
    apply();
  });

  void readPillSettings().then(apply, () => undefined);
  const timer = setInterval(() => {
    void readPillSettings().then(apply, () => undefined);
  }, TICK_MS);

  void client.paseo.agents
    .list({ subscribe: {}, signal: lifetime.signal })
    .then(({ subscription }) => {
      subscription.subscribe({
        snapshot: ({ entries }) => {
          for (const pill of pills.values()) pill.registration.remove();
          pills.clear();
          for (const { agent } of entries) register(agent);
        },
        update: (message) => {
          if (message.type !== "agent_update") return;
          const update = message.payload;
          if (update.kind === "remove") remove(update.agentId);
          else register(update.agent);
        },
      });
      return undefined;
    })
    .catch((error: unknown) => {
      if (!stopped) console.error("Bitwarden status pill: agent observation failed", error);
    });

  return () => {
    stopped = true;
    lifetime.abort();
    clearInterval(timer);
    void handle.release();
    for (const pill of pills.values()) pill.registration.remove();
    pills.clear();
  };
}
