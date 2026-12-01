import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Paseo has no plugin data directory. The daemon home is passed to the plugin
 * process as PASEO_HOME; state lives beside the plugin settings.
 */
export function dataDir(): string {
  return path.join(process.env.PASEO_HOME ?? os.homedir(), "plugin-data", "paseo-bitwarden");
}

export async function ensureDataDir(): Promise<string> {
  const dir = dataDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}
