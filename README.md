# paseo-bitwarden

A Paseo plugin that unlocks a Vaultwarden or Bitwarden vault and gives agents what they need without
the value landing in the chat: provider API keys as environment variables, Git credentials through a
helper, and short-lived files where a path is enough. Vaultwarden is the self-hosted server this was built and tested against; the
Bitwarden cloud works too, as long as the account has no device verification and either no two-step
login or API-key login turned on.

**Status 0.16.0.** Unlock, agent tools, file output, audit, a remembered unlock, an unlock surface,
environment injection, a lock notification, a Git credential helper, API-key login, and a live
status indicator are built.

## What works now

- `vault.unlock` logs in to Vaultwarden and unlocks the vault. The session key stays in daemon memory.
- `vault.lock` drops the session and deletes every file this plugin handed out.
- `vault.status` reports `{ locked, expiresAt?, user? }`.
- `vault.test` lists the item names of the configured collection. Names only, never values.
- `secret_get(name)` writes the item's `login.password` to a fresh `0600` file and returns
  `{ path, expiresAt }`. The value never appears in the tool result. Only items of the configured
  collection are served, matching `vault.test`.
- `secret_list()` returns the allowlist. `secret_lock()` locks the vault and deletes the files.
- The **items named in your mappings are the allowlist**. Any other name is refused before the CLI
  runs; there is no second list to maintain.
- Environment variables: a table of name → item. Every agent starts with them. Only allowed items
  are injected; a locked vault injects nothing and the agent starts without them.
- Git: a table of host → item under **Git hosts**. Every agent then gets a `credential.helper` that
  asks the plugin for that host's credentials, so `git push` works without a token on disk.
- **Mappings for** switches the two tables between the defaults (all projects) and one project.
  A project entry adds to the defaults or replaces single names for agents in that project. The list
  shows every repository project Paseo knows, whether or not it has a workspace right now, and hides
  Paseo's ad-hoc chat project.
- Every issued secret appends one line to `audit.jsonl` (time, agent ID, item name).
- The session expires after `unlockTtlMinutes` (default 30, `0` keeps it until Paseo restarts), each
  file after `fileTtlSeconds` (default 300, five minutes).
- A **Bitwarden** row in the sidebar footer, the screen it opens, and a Command Center entry reach
  the unlock form without going through the settings page. The row carries a colored dot: green open,
  red locked.
- A pill above the composer, next to the other plugin chips, shows a red or green dot and
  "vault locked" or "vault unlocked", and opens the unlock sheet on a press. In draft and New
  workspace composers, where no agent pill exists, the same state sits in the composer row and opens
  the unlock sheet as a modal. **Interface** hides the pill or the sidebar row and can replace the
  label; the dot always carries the state.
- The status is a plugin subscription, so it changes without a reload or a poll.
- If an agent starts while the vault is locked and environment variables are mapped, Paseo shows a
  notification. Tapping it opens the unlock screen; start the agent again after unlocking. It
  fires at most once a minute and not for background or internal sessions.

## Requirements

- Paseo 0.18.0 or later on the daemon and the app.
- Node 22 on the daemon machine.
- `npm install` in the plugin folder. This installs `@bitwarden/cli` as a runtime dependency; the
  plugin runs it from its own `node_modules`.
- Vaultwarden or Bitwarden over HTTPS. The Bitwarden CLI rejects plain `http://` server URLs.
- With a private CA: the CLI runs as a child of the daemon, so the daemon needs
  `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` in its environment. Public certificates need nothing.
- Daemon config `daemon.mcp.injectIntoAgents: true`, otherwise agents receive no Paseo tools at all.
- Optional: a dedicated Vaultwarden user that only holds the secrets Paseo should see. That is what
  makes the remembered unlock tolerable; see the boundary below.
- Optional, for two-step login: the **Log in with an API key** switch on, plus the API key stored
  from the settings screen (or `BW_CLIENTID`/`BW_CLIENTSECRET` in the daemon environment, which
  wins).

## Setup

1. Install the plugin folder on the daemon and make sure plugins are enabled.
2. Open the settings screen and fill in the server URL (`https://vault.example.com`), the user's
   email, and the collection ID. Leave the collection ID empty to use the personal vault.
3. Use the tables under **Environment variables** and **Git hosts**. The items you name there are
   exactly what the plugin may touch. **Mappings for** selects whether you edit the defaults or one
   project.
4. Enter the master password and press **Unlock**, then **List items** to check the collection.
   The same surface opens from the sidebar row **Bitwarden** or from the Command Center.

**Log in with an API key** runs `bw login --apikey` instead of `bw login <email> --passwordenv`. That
skips the password login and any two-step prompt, because the API key acts as the second factor. The
pair comes from `BW_CLIENTID` and `BW_CLIENTSECRET` when the daemon environment has them, otherwise
from the key you store from this screen: `client_id` and `client_secret` from Vaultwarden's
**Settings → Security → API Key**, written as a `0600` file at
`<PASEO_HOME>/plugin-data/paseo-bitwarden/credentials.json`. Remove it with the same screen. It does **not** remove the master
password: the vault is end-to-end encrypted, so `bw unlock` still needs it. An account without a
master password, such as an SSO-only login, cannot be unlocked by the CLI at all, with or without an
API key. Without both variables the unlock fails with `api_key_missing`.

**Interface** has two switches: the composer pill and the sidebar row can each be hidden. **Pill
label** replaces "vault locked" and "vault unlocked" with one fixed word; leave it empty to keep the
state in the label, since the dot alone is the only color signal.

**Remember the unlock** stores the session key as `0600` under
`<PASEO_HOME>/plugin-data/paseo-bitwarden/session.json`, so a daemon or plugin restart comes back
unlocked. Turning the switch off, locking, and the end of the session lifetime all delete the file.
Only use it on a machine that only runs Paseo, and with a Vaultwarden user that holds nothing else.

## How it works

Each call starts one process: `node node_modules/@bitwarden/cli/build/bw.js <command>`. The unlock
receives the password through `--passwordenv BW_PASSWORD`, which reads it from the child's
environment; it is never an argument and never written to disk. The login does the same unless
API-key login is on. Later calls pass the session key
through `BW_SESSION`. The plugin sets the server URL only when it differs from the CLI's stored
value, because the CLI refuses a server change while an account is logged in.

Paseo bundles plugin server code, so the bundle has no reliable path to its own folder. The plugin
finds the CLI through `PASEO_HOME/config.json`: it takes the install path whose `package.json` is
named `paseo-bitwarden` and runs the CLI from that folder.

`secret_get` reads the `login.password` field of a login item. Items without one fail with
`no_value`; the fallback to custom fields is deliberately not built. Lookups go through one
`bw list items` call and are filtered to the configured collection, so an allowlisted name from
another collection is `not_found`.

For Git, the plugin writes a small Node credential helper into its data directory and starts an HTTP
endpoint on `127.0.0.1:8787` (override with `PASEO_BITWARDEN_HELPER_PORT`). Agents receive
`GIT_CONFIG_COUNT=1`, `GIT_CONFIG_KEY_0=credential.helper` and the script path, so git uses the
helper without an entry in `.gitconfig` and without an image change. The helper sends the request's
host and a bearer token from a `0600` file; the plugin answers with the mapped item's username and
password. A locked vault answers `423`, and git reports the missing credential.

A project entry is merged over the defaults: `envItems` and `gitCredentialItems` of that project win
key by key. The effective set of items for a project is therefore defaults plus that project's own
entries; nothing outside the configured mappings is read. Agents are matched to a project through their workspace, so a
worktree inherits its repository's entry.

When an agent opens, the plugin reads the mapped items in one `bw list items` call and adds them to
the launch environment. That environment is not saved with the agent; it exists in the provider
process for as long as the agent runs. A locked vault injects nothing, so the notification is the
only hint a human gets; unlocking afterwards does not retrofit a running session. Files are written to
`~/.cache/paseo-bitwarden` (fixed, not configurable), directory `0700`, file `0600`, through a
temporary file and `rename`, so a reader never sees a partial value and an existing symlink is
replaced rather than followed. A timer deletes the file when its lifetime ends; locking deletes all
remaining files.

`vault.status.changed` is a plugin subscription: the plugin pushes the current status to every
connected client on subscribe and after every change (unlock, lock, expiry, restored session).

The audit log is `<PASEO_HOME>/plugin-data/paseo-bitwarden/audit.jsonl`, one JSON object per line:
`{"time": "...", "agentId": "...", "item": "..."}`. If the audit write fails, the file is deleted
again and the tool call fails.

Every change on the settings screen saves itself after a short pause; there is no save button. The
screen shows a warning when the last change could not be stored.

## Where things are stored

Paseo stores the settings document itself; the plugin only reads it. Everything else lives in the
daemon home.

| What | Path |
| --- | --- |
| Settings (no secrets) | `<PASEO_HOME>/plugin-settings/paseo-bitwarden/vault.json` |
| Audit log | `<PASEO_HOME>/plugin-data/paseo-bitwarden/audit.jsonl` |
| Remembered session (optional) | `<PASEO_HOME>/plugin-data/paseo-bitwarden/session.json` |
| API key (optional) | `<PASEO_HOME>/plugin-data/paseo-bitwarden/credentials.json` |
| Git helper script and token | `<PASEO_HOME>/plugin-data/paseo-bitwarden/git-credential-paseo`, `helper-token` |
| Handed-out secret files | `~/.cache/paseo-bitwarden/` |

## Security boundary

After an unlock, the session key can read everything the Vaultwarden user is allowed to see. Any
process in the container that obtains that key can use it. The collection and the item allowlist
narrow what this plugin hands out; they do not protect the vault from the agent process itself.
Someone who needs that isolation needs a different uid or a different container.

An injected environment variable is readable by everything that agent runs, including shell commands,
and by the model if the agent prints it. It is passed to the provider process only and never written
to the agent's saved configuration.

The Git helper listens on localhost only and requires the bearer token from
`<PASEO_HOME>/plugin-data/paseo-bitwarden/helper-token`. Anything that can read that file can fetch
the mapped Git credentials by host; the allowlist still applies. The helper is not installed into
the image, so `git` outside a Paseo agent does not use it.

A handed-out file is plaintext on disk until it expires. Anything running as the daemon user can
read it during that window; the lifetime is the only limit. The audit log is a plain file, not
tamper-proof. Paseo stores the settings document as plain JSON, so it deliberately holds no secret.
The session key is only written to disk when **Remember the unlock** is on; then it is a `0600` file
that anything running as the daemon user can read, and it opens the whole vault until it is deleted.

## Error codes

`not_configured`, `https_required`, `auth_failed`, `api_key_missing`, `unreachable`, `rate_limited`,
`settings_invalid`, `bw_not_installed`, `bw_failed`, `locked`, `not_allowed`, `not_found`, `no_value`,
`audit_failed`, `unlock_failed`.

## Development

```bash
npm install
npm run typecheck
paseo plugin install "$PWD"
paseo plugin reload paseo-bitwarden
paseo plugin logs paseo-bitwarden
```

MIT licensed.
