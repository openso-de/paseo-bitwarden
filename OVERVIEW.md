# Bitwarden Secrets

Unlocks a self-hosted Vaultwarden vault from Paseo. An agent asks Paseo for a named secret and gets a
short-lived file path instead of the value. This release covers the unlock: a settings screen plus
`vault.unlock`, `vault.lock`, `vault.status`, and `vault.test`.

## How it works

The plugin runs the Bitwarden CLI from its own `node_modules`, one process per call. The master
password reaches the CLI through its environment, never through arguments, a settings file, or a log
line. The session key returned by the unlock stays in daemon memory and is forgotten after the
configured lifetime, 30 minutes by default; there is no timer on the server side, so the plugin
enforces the limit itself.

## Setup

The daemon machine needs Node 22 and the plugin folder needs `npm install`, which brings the
Bitwarden CLI. Enter the Vaultwarden base URL, the user's email, and the collection ID in the plugin
settings, then unlock with the master password. The server URL must use HTTPS: the Bitwarden CLI
refuses plain HTTP. A private CA has to be trusted by the daemon process through
`NODE_EXTRA_CA_CERTS`.

## Settings and data

The settings document holds the server URL, email, collection ID, the item allowlist, the unlock
lifetime, the file lifetime, the output directory, and the remember switch. It holds no secret.
`vault.test` reads item names of one collection and returns only the names. Nothing leaves the
machine: the plugin talks to the configured Vaultwarden server and nowhere else.

## Limits

After an unlock, anything the Vaultwarden user can see is readable with the session key by any
process that has it. The collection and the allowlist narrow what this plugin hands out; they do not
isolate the vault from the agent. This release hands out no files or values yet, and nothing is
written to disk.
