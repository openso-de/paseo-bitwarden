# paseo-bitwarden

A Paseo plugin that unlocks a self-hosted Vaultwarden vault for agents.

**Status 0.1.0: unlock only.** This slice adds the settings screen and the four vault RPCs. Agent tools
(`secret_get`, `secret_list`, `secret_lock`), short-lived files, the audit log, and the Git credential
helper follow in later slices.

## What works now

- `vault.unlock` logs in to Vaultwarden and unlocks the vault. The session key stays in daemon memory.
- `vault.lock` drops the session immediately.
- `vault.status` reports `{ locked, expiresAt?, user? }`.
- `vault.test` lists the item names of the configured collection. Names only, never values.
- The session expires after `unlockTtlMinutes` (default 30) and the status returns to locked.
- Settings screen under **Settings → Plugins → Bitwarden secrets**.

## Requirements

- Paseo 0.18.1 or later on the daemon and the app.
- Node 22 on the daemon machine.
- `npm install` in the plugin folder. This installs `@bitwarden/cli` as a runtime dependency; the
  plugin runs it from its own `node_modules`.
- Vaultwarden over HTTPS. The Bitwarden CLI rejects plain `http://` server URLs.
- With a private CA: the CLI runs as a child of the daemon, so the daemon needs
  `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` in its environment. Public certificates need nothing.

## Setup

1. Install the plugin folder on the daemon and make sure plugins are enabled.
2. Open the settings screen and fill in the server URL (`https://vault.example.com`), the user's
   email, and the collection ID. Leave the collection ID empty to use the personal vault.
3. Enter the master password and press **Unlock**, then **List items** to check the collection.

The plugin never asks for the master password anywhere else, and the settings document holds no
secrets.

## How it works

Each call starts one process: `node node_modules/@bitwarden/cli/build/bw.js <command>`. The login and
unlock commands receive the password through `--passwordenv BW_PASSWORD`, which reads it from the
child's environment; it is never an argument and never written to disk. Later calls pass the session
key through `BW_SESSION`. The plugin sets the server URL only when it differs from the CLI's stored
value, because the CLI refuses a server change while an account is logged in.

Paseo bundles plugin server code, so the bundle has no reliable path to its own folder. The plugin
finds the CLI through `PASEO_HOME/config.json`: it takes the install path whose `package.json` is
named `paseo-bitwarden` and runs the CLI from that folder.

## Security boundary

After an unlock, the session key can read everything the Vaultwarden user is allowed to see. Any
process in the container that obtains that key can use it. The collection and the item allowlist
narrow what this plugin hands out; they do not protect the vault from the agent process itself.
Someone who needs that isolation needs a different uid or a different container.

The session key lives in daemon memory only. This release writes no session and no secret to disk.
Paseo stores the settings document as plain JSON, so it deliberately holds no secret.

## Development

```bash
npm install
npm run typecheck
paseo plugin install "$PWD"
paseo plugin reload paseo-bitwarden
paseo plugin logs paseo-bitwarden
```

MIT licensed.
