import { execCommand, type PluginSettings } from "@getpaseo/plugin/server";
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import type { vaultSettings } from "../shared/settings";
import { readCredentials } from "./credentials";
import { dataDir, ensureDataDir } from "./data";
import { removeIssuedFiles } from "./files";

type Values = z.output<typeof vaultSettings.schema>;
type VaultSettings = PluginSettings<typeof vaultSettings.schema>;

/** Relative to the plugin package; @bitwarden/cli is a runtime dependency of this plugin. */
const BW_ENTRY = "node_modules/@bitwarden/cli/build/bw.js";
const PLUGIN_PACKAGE = "paseo-bitwarden";
const MAX_ERROR_LENGTH = 300;

interface Session {
  key: string;
  /** Absent when unlockTtlMinutes is 0: the session lasts until the process stops. */
  expiresAt?: number;
  user: string;
}

interface CipherRow {
  name?: string;
  organizationId?: string | null;
  collectionIds?: string[];
  login?: { username?: string; password?: string };
}

let session: Session | null = null;
let expiryTimer: NodeJS.Timeout | undefined;
let restoreTask: Promise<void> | undefined;
type StatusListener = (status: { locked: boolean; expiresAt?: string; user?: string }) => void;
const statusListeners = new Set<StatusListener>();
let bwScript: string | undefined;
/** `bw` keeps one data file and takes a lock; run one command at a time. */
let queue: Promise<unknown> = Promise.resolve();

function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Paseo bundles server code, so `import.meta.url` and `__dirname` do not point at the
 * plugin directory. The daemon passes PASEO_HOME and records every installed plugin
 * with its path in the config; this plugin owns the package.json named below.
 */
async function findBw(): Promise<string> {
  if (bwScript) return bwScript;
  const home = process.env.PASEO_HOME;
  if (home) {
    try {
      const config = JSON.parse(await readFile(path.join(home, "config.json"), "utf8")) as {
        plugins?: Record<string, { path?: string }>;
      };
      for (const entry of Object.values(config.plugins ?? {})) {
        if (!entry?.path) continue;
        const candidate = path.join(entry.path, BW_ENTRY);
        if (!existsSync(candidate)) continue;
        const pkg = JSON.parse(await readFile(path.join(entry.path, "package.json"), "utf8")) as {
          name?: string;
        };
        // npm installs may carry a scope, so match the bare name or @scope/name.
        if (pkg.name !== PLUGIN_PACKAGE && !pkg.name?.endsWith(`/${PLUGIN_PACKAGE}`)) continue;
        bwScript = candidate;
        return candidate;
      }
    } catch {
      // Fall through to the error below; a readable config is not required to report it.
    }
  }
  throw new Error("bw_not_installed");
}

/** Map a `bw` failure onto a stable code. The raw text never contains a secret. */
function describe(error: unknown): string {
  const clean = (error instanceof Error ? error.message : String(error)).replace(/\s+/gu, " ").trim();
  if (/username or password is incorrect|invalid master password|cryptography error|decryption operation failed|incorrect client_secret|incorrect client_id|invalid_client/iu.test(clean)) {
    return "auth_failed";
  }
  if (/insecure url/iu.test(clean)) return "https_required";
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|getaddrinfo|Unable to fetch|fetch failed|socket hang up/iu.test(clean)) {
    return "unreachable";
  }
  if (/invalid session|not logged in|session key/iu.test(clean)) return "locked";
  if (/rate limit/iu.test(clean)) return "rate_limited";
  if (/not found/iu.test(clean)) return "not_found";
  return clean.slice(0, MAX_ERROR_LENGTH) || "bw_failed";
}

export async function runBw(
  args: string[],
  env: NodeJS.ProcessEnv = {},
  timeout = 60_000,
): Promise<{ stdout: string; stderr: string }> {
  const script = await findBw();
  try {
    return await execCommand(process.execPath, [script, ...args], {
      env: { ...process.env, BW_NOINTERACTION: "true", ...env },
      timeout,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    // Node repeats the whole command line in `message`; the CLI text is in stderr.
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(describe(stderr ? stderr : error));
  }
}

async function readStatus(): Promise<{ serverUrl?: string; status?: string }> {
  const { stdout } = await runBw(["status"], {}, 30_000);
  try {
    return JSON.parse(stdout) as { serverUrl?: string; status?: string };
  } catch {
    // Older data files or a warning line before the JSON: treat as unauthenticated.
    return {};
  }
}

export async function readValues(settings: VaultSettings): Promise<Values> {
  const state = await settings.read();
  if (state.status !== "ready") throw new Error("settings_invalid");
  return state.values;
}

function emitStatus(): void {
  const status = currentStatus();
  for (const listener of [...statusListeners]) {
    try {
      listener(status);
    } catch {
      // A broken client listener must not break the session.
    }
  }
}

function clearSession(): void {
  session = null;
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = undefined;
  }
  emitStatus();
}

function armExpiry(expiresAt?: number): void {
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = undefined;
  }
  if (expiresAt === undefined) return;
  expiryTimer = setTimeout(() => {
    clearSession();
    // A remembered key must not outlive the session it belongs to.
    void deletePersistedSession().catch(() => undefined);
  }, Math.max(0, expiresAt - Date.now()));
  expiryTimer.unref();
}

function currentStatus(): { locked: boolean; expiresAt?: string; user?: string } {
  if (session?.expiresAt !== undefined && session.expiresAt <= Date.now()) clearSession();
  if (!session) return { locked: true };
  return {
    locked: false,
    ...(session.expiresAt === undefined ? {} : { expiresAt: new Date(session.expiresAt).toISOString() }),
    user: session.user,
  };
}

async function persistSession(current: Session): Promise<void> {
  const file = path.join(await ensureDataDir(), "session.json");
  await writeFile(file, `${JSON.stringify(current)}\n`, { mode: 0o600 });
}

async function deletePersistedSession(): Promise<void> {
  try {
    await unlink(path.join(await ensureDataDir(), "session.json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function readPersistedSession(): Promise<Session | null> {
  try {
    const parsed = JSON.parse(await readFile(path.join(dataDir(), "session.json"), "utf8")) as Partial<Session>;
    if (typeof parsed.key !== "string" || parsed.key.length === 0) return null;
    if (typeof parsed.user !== "string") return null;
    if (parsed.expiresAt !== undefined && typeof parsed.expiresAt !== "number") return null;
    return {
      key: parsed.key,
      user: parsed.user,
      ...(typeof parsed.expiresAt === "number" ? { expiresAt: parsed.expiresAt } : {}),
    };
  } catch {
    return null;
  }
}

async function restoreSession(): Promise<void> {
  if (session) return;
  const saved = await readPersistedSession();
  if (!saved) return;
  if (saved.expiresAt !== undefined && saved.expiresAt <= Date.now()) {
    await deletePersistedSession();
    return;
  }
  try {
    // Session keys never expire on the server; ask the CLI whether this one still opens.
    await runBw(["unlock", "--check"], { BW_SESSION: saved.key }, 30_000);
  } catch {
    await deletePersistedSession();
    return;
  }
  session = saved;
  armExpiry(saved.expiresAt);
  emitStatus();
}

/** Runs the restore at most once; every RPC and tool waits for it. */
function ensureRestored(): Promise<void> {
  restoreTask ??= serial(restoreSession).catch(() => undefined);
  return restoreTask;
}

/** Resolves once a remembered session had its chance to come back. */
export async function ready(): Promise<void> {
  await ensureRestored();
}

function requireSession(): Session {
  currentStatus();
  if (!session) throw new Error("locked");
  return session;
}

/** True when no session is open, including an expired one. */
export function isLocked(): boolean {
  currentStatus();
  return session === null;
}

/** Throws `locked` when no session is open. */
export function assertUnlocked(): void {
  requireSession();
}

async function unlock(settings: VaultSettings, masterPassword: string): Promise<{ expiresAt?: string }> {
  const values = await readValues(settings);
  const serverUrl = values.serverUrl.trim();
  const email = values.email.trim();
  if (!serverUrl || !email) throw new Error("not_configured");
  if (!serverUrl.startsWith("https://")) throw new Error("https_required");


  try {
    const before = await readStatus();
    const trimSlash = (url: string) => url.replace(/\/+$/u, "");
    const authenticated = before.status === "locked" || before.status === "unlocked";
    // `bw config server` refuses to run while an account is logged in, so only
    // touch the server setting when it differs or nothing is logged in.
    if (trimSlash(before.serverUrl ?? "") !== trimSlash(serverUrl)) {
      if (authenticated) await runBw(["logout"], {}, 30_000);
      await runBw(["config", "server", serverUrl], {}, 30_000);
    }
    if (!authenticated || trimSlash(before.serverUrl ?? "") !== trimSlash(serverUrl)) {
      if (values.useApiKeyLogin) {
        // The API key skips the password login and any two-step prompt. Unlocking
        // still needs the master password, because the vault is end-to-end encrypted.
        const credentials = await readCredentials();
        if (!credentials) throw new Error("api_key_missing");
        await runBw(
          ["login", "--apikey", "--raw"],
          { BW_CLIENTID: credentials.clientId, BW_CLIENTSECRET: credentials.clientSecret },
          120_000,
        );
      } else {
        await runBw(
          ["login", email, "--passwordenv", "BW_PASSWORD", "--raw"],
          { BW_PASSWORD: masterPassword },
          120_000,
        );
      }
    }
    const { stdout } = await runBw(
      ["unlock", "--passwordenv", "BW_PASSWORD", "--raw"],
      { BW_PASSWORD: masterPassword },
      120_000,
    );
    const key = stdout.trim();
    if (!key) throw new Error("unlock_failed");

    const ttlMinutes = Math.max(0, Math.floor(values.unlockTtlMinutes));
    const expiresAt = ttlMinutes === 0 ? undefined : Date.now() + ttlMinutes * 60_000;
    session = { key, expiresAt, user: email };
    armExpiry(expiresAt);
    emitStatus();
    if (values.rememberSession) {
      await persistSession(session).catch((error: unknown) => {
        console.error("Could not save the Bitwarden session key", error);
      });
    }
    return expiresAt === undefined ? {} : { expiresAt: new Date(expiresAt).toISOString() };
  } catch (error) {
    const message = describe(error);
    // The password only travels in the environment, but never echo it even if a
    // future `bw` release starts printing it.
    throw new Error(masterPassword && message.includes(masterPassword) ? "unlock_failed" : message);
  }
}

async function lock(): Promise<{ locked: true }> {
  clearSession();
  await deletePersistedSession();
  await removeIssuedFiles();
  return { locked: true };
}

/** Items of the configured collection, or of the personal vault when none is set. */
async function scopedRows(settings: VaultSettings): Promise<CipherRow[]> {
  const active = requireSession();
  const values = await readValues(settings);
  const collectionId = values.collectionId.trim();
  const { stdout } = await runBw(["list", "items", "--raw"], { BW_SESSION: active.key }, 60_000);

  let rows: CipherRow[];
  try {
    rows = JSON.parse(stdout) as CipherRow[];
  } catch {
    throw new Error("bw_failed");
  }
  if (!Array.isArray(rows)) throw new Error("bw_failed");

  return collectionId
    ? rows.filter((row) => row.collectionIds?.includes(collectionId))
    : rows.filter((row) => !row.organizationId);
}

async function listNames(settings: VaultSettings): Promise<{ items: string[] }> {
  const rows = await scopedRows(settings);
  return {
    items: rows.flatMap((row) => (typeof row.name === "string" ? [row.name] : [])),
  };
}

export interface Login {
  username: string | null;
  password: string | null;
}

/**
 * One `bw list items` for every requested name. A name the configured collection
 * does not contain is absent from the map; a `null` field means the item has none.
 */
export async function readLogins(
  settings: VaultSettings,
  names: string[],
): Promise<Map<string, Login>> {
  const wanted = new Set(names);
  const found = new Map<string, Login>();
  for (const row of await scopedRows(settings)) {
    if (typeof row.name !== "string" || !wanted.has(row.name) || found.has(row.name)) continue;
    const password = row.login?.password;
    const username = row.login?.username;
    found.set(row.name, {
      username: typeof username === "string" && username.length > 0 ? username : null,
      password: typeof password === "string" && password.length > 0 ? password : null,
    });
  }
  return found;
}

export interface Vault {
  unlock(input: { masterPassword: string }): Promise<{ expiresAt?: string }>;
  lock(): Promise<{ locked: true }>;
  status(): Promise<{ locked: boolean; expiresAt?: string; user?: string }>;
  test(): Promise<{ items: string[] }>;
  onStatusChange(listener: StatusListener): () => void;
  dispose(): Promise<void>;
}

export function createVault(settings: VaultSettings): Vault {
  const unsubscribe = settings.subscribe(async (state) => {
    if (state.status !== "ready") return;
    if (!state.values.rememberSession) {
      await deletePersistedSession();
      return;
    }
    // Turning the switch on remembers the session that is already open.
    if (session) await persistSession(session);
  });
  void ensureRestored();
  return {
    unlock: async (input) => {
      await ensureRestored();
      return serial(() => unlock(settings, input.masterPassword));
    },
    lock: () => serial(() => lock()),
    status: async () => {
      await ensureRestored();
      return currentStatus();
    },
    test: async () => {
      await ensureRestored();
      return serial(() => listNames(settings));
    },
    onStatusChange: (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    dispose: async () => {
      unsubscribe();
      clearSession();
      statusListeners.clear();
      await removeIssuedFiles();
    },
  };
}
