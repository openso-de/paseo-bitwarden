# paseo-bitwarden

A Paseo plugin that unlocks a self-hosted Vaultwarden vault and hands named secrets to Paseo agents
as short-lived files.

**Status 0.2.0.** Unlock, agent tools, file output, and audit are built. The Git credential helper
follows in a later slice.

## What works now

- `vault.unlock` logs in to Vaultwarden and unlocks the vault. The session key stays in daemon memory.
- `vault.lock` drops the session and deletes every file this plugin handed out.
- `vault.status` reports `{ locked, expiresAt?, user? }`.
- `vault.test` lists the item names of the configured collection. Names only, never values.
- `secret_get(name)` writes the item's `login.password` to a fresh `0600` file and returns
  `{ path, expiresAt }`. The value never appears in the tool result.
- `secret_list()` returns the allowlist. `secret_lock()` locks the vault and deletes the files.
- Item names not on `allowedItems` are refused before the CLI runs.
- Every issued secret appends one line to `audit.jsonl` (time, agent ID, item name).
- The session expires after `unlockTtlMinutes` (default 30), each file after `fileTtlSeconds`
  (default 120).

## Requirements

- Paseo 0.18.0 or later on the daemon and the app.
- Node 22 on the daemon machine.
- `npm install` in the plugin folder. This installs `@bitwarden/cli` as a runtime dependency; the
  plugin runs it from its own `node_modules`.
- Vaultwarden over HTTPS. The Bitwarden CLI rejects plain `http://` server URLs.
- With a private CA: the CLI runs as a child of the daemon, so the daemon needs
  `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` in its environment. Public certificates need nothing.
- Daemon config `daemon.mcp.injectIntoAgents: true`, otherwise agents receive no Paseo tools at all.

## Setup

1. Install the plugin folder on the daemon and make sure plugins are enabled.
2. Open the settings screen and fill in the server URL (`https://vault.example.com`), the user's
   email, and the collection ID. Leave the collection ID empty to use the personal vault.
3. Add the item names the agent may receive to **Allowed items**.
4. Enter the master password and press **Unlock**, then **List items** to check the collection.

## How it works

Each call starts one process: `node node_modules/@bitwarden/cli/build/bw.js <command>`. Login and
unlock receive the password through `--passwordenv BW_PASSWORD`, which reads it from the child's
environment; it is never an argument and never written to disk. Later calls pass the session key
through `BW_SESSION`. The plugin sets the server URL only when it differs from the CLI's stored
value, because the CLI refuses a server change while an account is logged in.

Paseo bundles plugin server code, so the bundle has no reliable path to its own folder. The plugin
finds the CLI through `PASEO_HOME/config.json`: it takes the install path whose `package.json` is
named `paseo-bitwarden` and runs the CLI from that folder.

`secret_get` reads the `login.password` field of a login item. Items without one fail with
`no_value`; the fallback to custom fields is deliberately not built. Files are written to
`materializeDir` (default `~/.cache/paseo-bitwarden`), directory `0700`, file `0600`, through a
temporary file and `rename`, so a reader never sees a partial value and an existing symlink is
replaced rather than followed. A timer deletes the file when its lifetime ends; locking deletes all
remaining files.

The audit log is `<PASEO_HOME>/plugin-data/paseo-bitwarden/audit.jsonl`, one JSON object per line:
`{"time": "...", "agentId": "...", "item": "..."}`. If the audit write fails, the file is deleted
again and the tool call fails.

## Security boundary

After an unlock, the session key can read everything the Vaultwarden user is allowed to see. Any
process in the container that obtains that key can use it. The collection and the item allowlist
narrow what this plugin hands out; they do not protect the vault from the agent process itself.
Someone who needs that isolation needs a different uid or a different container.

A handed-out file is plaintext on disk until it expires. Anything running as the daemon user can
read it during that window; the lifetime is the only limit. The audit log is a plain file, not
tamper-proof. Paseo stores the settings document as plain JSON, so it deliberately holds no secret,
and the session key is never written to disk.

## Error codes

`not_configured`, `https_required`, `auth_failed`, `unreachable`, `rate_limited`, `settings_invalid`,
`bw_not_installed`, `bw_failed`, `locked`, `not_allowed`, `not_found`, `no_value`, `audit_failed`,
`unlock_failed`.

## Development

```bash
npm install
npm run typecheck
paseo plugin install "$PWD"
paseo plugin reload paseo-bitwarden
paseo plugin logs paseo-bitwarden
```

MIT licensed.
