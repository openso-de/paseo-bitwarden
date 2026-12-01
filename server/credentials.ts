import { chmod, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir, ensureDataDir } from "./data";

export interface ApiCredentials {
  clientId: string;
  clientSecret: string;
}

const FILE = "credentials.json";

/**
 * The environment wins, so a container can inject the pair; otherwise the file
 * written from the settings screen is used. Neither path ever stores the pair in
 * the settings document.
 */
export async function readCredentials(): Promise<ApiCredentials | null> {
  const clientId = process.env.BW_CLIENTID;
  const clientSecret = process.env.BW_CLIENTSECRET;
  if (clientId && clientSecret) return { clientId, clientSecret };

  try {
    const parsed = JSON.parse(await readFile(path.join(dataDir(), FILE), "utf8")) as Partial<ApiCredentials>;
    if (typeof parsed.clientId !== "string" || typeof parsed.clientSecret !== "string") return null;
    if (parsed.clientId.length === 0 || parsed.clientSecret.length === 0) return null;
    return { clientId: parsed.clientId, clientSecret: parsed.clientSecret };
  } catch {
    return null;
  }
}

export async function writeCredentials(credentials: ApiCredentials): Promise<void> {
  const file = path.join(await ensureDataDir(), FILE);
  await writeFile(file, `${JSON.stringify(credentials)}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
}

export async function clearCredentials(): Promise<void> {
  try {
    await unlink(path.join(dataDir(), FILE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
