import type { PluginSettings } from "@getpaseo/plugin/server";
import { randomBytes } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import type { z } from "zod";
import type { vaultSettings } from "../shared/settings";
import { effectiveMappings } from "../shared/mappings";
import { ensureDataDir } from "./data";
import { readLogins, readValues } from "./vault";

type VaultSettings = PluginSettings<typeof vaultSettings.schema>;

/** Localhost only; the agent's git process runs in the same machine or container. */
const PORT = Number(process.env.PASEO_BITWARDEN_HELPER_PORT ?? 8787);
const TOKEN_FILE = "helper-token";
const SCRIPT_FILE = "git-credential-paseo";

// Written next to the token. Node is present wherever Paseo runs, so the helper
// needs no curl and no JSON tool. Git runs it with the request on stdin.
const SCRIPT = `#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const http = require("node:http");
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", () => {
  const match = input.match(/^host=(.*)$/m);
  if (!match) return;
  let token;
  try {
    token = fs.readFileSync(__TOKEN__, "utf8").trim();
  } catch {
    return;
  }
  const request = http.request(
    {
      host: "127.0.0.1",
      port: __PORT__,
      path:
        "/git-credential?host=" +
        encodeURIComponent(match[1]) +
        (process.env.PASEO_BITWARDEN_WORKSPACE
          ? "&workspace=" + encodeURIComponent(process.env.PASEO_BITWARDEN_WORKSPACE)
          : ""),
      headers: { authorization: "Bearer " + token },
    },
    (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        if (response.statusCode !== 200) return;
        let parsed;
        try {
          parsed = JSON.parse(body);
        } catch {
          return;
        }
        if (!parsed || typeof parsed.password !== "string") return;
        process.stdout.write("username=" + (parsed.username || "git") + "\\n");
        process.stdout.write("password=" + parsed.password + "\\n");
      });
    },
  );
  request.on("error", () => undefined);
  request.end();
});
`;

export interface GitHelper {
  /** Absolute path to the helper script; injected as `credential.helper`. */
  scriptPath: string;
  stop(): Promise<void>;
}

async function ensureToken(directory: string): Promise<string> {
  const file = path.join(directory, TOKEN_FILE);
  try {
    const token = (await readFile(file, "utf8")).trim();
    if (token.length > 0) return token;
  } catch {
    // Create it below.
  }
  const token = randomBytes(24).toString("hex");
  await writeFile(file, `${token}\n`, { mode: 0o600 });
  return token;
}

async function answer(
  name: "envItems" | "gitCredentialItems",
  host: string,
  workspaceId: string | null,
  settings: VaultSettings,
  res: import("node:http").ServerResponse,
): Promise<void> {
  const values = await readValues(settings);
  const mapping = effectiveMappings(values, workspaceId)[name];
  const item = mapping[host];
  if (!item) {
    res.writeHead(404, { "content-type": "text/plain" }).end("no_item");
    return;
  }
  if (!values.allowedItems.includes(item)) {
    res.writeHead(403, { "content-type": "text/plain" }).end("not_allowed");
    return;
  }
  const login = (await readLogins(settings, [item])).get(item);
  if (!login?.password) {
    res.writeHead(404, { "content-type": "text/plain" }).end("not_found");
    return;
  }
  res
    .writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ username: login.username ?? "git", password: login.password }));
}

/**
 * Serves one HTTP endpoint on localhost so `git` can ask for a credential
 * without a copy of the vault. The bearer token lives next to the session key.
 * Errors carry a code, never a value.
 */
export async function startGitHelper(settings: VaultSettings): Promise<GitHelper | null> {
  const directory = await ensureDataDir();
  const token = await ensureToken(directory);
  const scriptPath = path.join(directory, SCRIPT_FILE);
  const script = SCRIPT.replace("__TOKEN__", JSON.stringify(path.join(directory, TOKEN_FILE))).replace(
    "__PORT__",
    String(PORT),
  );
  await writeFile(scriptPath, script, { mode: 0o700 });
  await chmod(scriptPath, 0o700);

  const server: Server = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method !== "GET" || url.pathname !== "/git-credential") {
          res.writeHead(404, { "content-type": "text/plain" }).end("not_found");
          return;
        }
        if (req.headers.authorization !== `Bearer ${token}`) {
          res.writeHead(401, { "content-type": "text/plain" }).end("unauthorized");
          return;
        }
        await answer(
          "gitCredentialItems",
          url.searchParams.get("host") ?? "",
          url.searchParams.get("workspace"),
          settings,
          res,
        );
      } catch (error) {
        const locked = error instanceof Error && error.message === "locked";
        res.writeHead(locked ? 423 : 500, { "content-type": "text/plain" }).end(locked ? "locked" : "error");
      }
    })();
  });

  server.on("error", (error) => {
    console.error("Bitwarden git helper could not listen", error.message);
  });
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Bitwarden git helper on 127.0.0.1:${PORT}`);
  });

  return {
    scriptPath,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}
