import type {
  PluginButtonContentProps,
  PluginButtonIconProps,
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { View } from "react-native";
import { type VaultStatus, vaultStatusSubscription } from "../shared/vault";
import { UnlockPanel } from "./unlock-panel";

const NO_INPUT = {};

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

function text(locked: boolean): { label: string; title: string } {
  // The label names what is locked: a bare "locked" next to other chips reads as nothing.
  return {
    label: locked ? "vault locked" : "vault unlocked",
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

  const apply = () => {
    const { label, title } = text(status.locked);
    for (const pill of pills.values()) {
      pill.registration.update({ icon: makeDot(status.locked), label, title });
    }
  };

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

    const { label, title } = text(status.locked);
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
          behavior: { kind: "popover", Content: PillContent },
        },
      }),
    });
  };

  const handle = client.subscribe(vaultStatusSubscription, NO_INPUT, (event) => {
    status = event;
    apply();
  });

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
    void handle.release();
    for (const pill of pills.values()) pill.registration.remove();
    pills.clear();
  };
}
