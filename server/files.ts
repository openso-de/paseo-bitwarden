import { randomBytes } from "node:crypto";
import { chmod, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

interface Issued {
  timer: NodeJS.Timeout;
}

const issued = new Map<string, Issued>();

function expandHome(directory: string): string {
  const trimmed = directory.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2));
  return path.resolve(trimmed);
}

/** A name may contain slashes and dots; never let it become a path segment. */
function safeName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/gu, "_").replace(/^\.+$/u, "_");
  return cleaned.slice(0, 64) || "item";
}

/** Remove one handed-out file; a missing file is not an error. */
export async function removeIssuedFile(file: string): Promise<void> {
  const entry = issued.get(file);
  if (entry) {
    clearTimeout(entry.timer);
    issued.delete(file);
  }
  try {
    await unlink(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** Removes every file this plugin process handed out. */
export async function removeIssuedFiles(): Promise<void> {
  await Promise.all([...issued.keys()].map((file) => removeIssuedFile(file)));
}

/**
 * Writes the value to a fresh 0600 file and removes it after `ttlSeconds`.
 * The write goes to a temp file and is renamed into place, so a reader never
 * sees a partial value and an existing symlink is replaced, not followed.
 */
export async function writeSecretFile(
  directory: string,
  name: string,
  value: string,
  ttlSeconds: number,
): Promise<{ path: string; expiresAt: string }> {
  const target = expandHome(directory);
  await mkdir(target, { recursive: true, mode: 0o700 });
  // mkdir does not tighten a directory that already exists.
  try {
    await chmod(target, 0o700);
  } catch {
    // A directory owned by someone else: the file mode below still protects the value.
  }

  const file = path.join(target, `${safeName(name)}-${randomBytes(4).toString("hex")}`);
  const temp = path.join(target, `.${path.basename(file)}.tmp`);
  await writeFile(temp, value, { mode: 0o600, flag: "wx" });
  try {
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }

  const ttl = Math.max(1, Math.floor(ttlSeconds));
  const timer = setTimeout(() => {
    void removeIssuedFile(file);
  }, ttl * 1000);
  timer.unref();
  issued.set(file, { timer });
  return { path: file, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
}
