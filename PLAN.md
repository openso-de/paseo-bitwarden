# paseo-bitwarden — Plan

Ein Paseo-Plugin, das einem Agenten Secrets aus einer **Vaultwarden**-Instanz gibt — ohne dass der Wert je im Modellkontext landet.

Dieses Dokument ist die Übergabe. Alles, was in der Planungsrunde entschieden wurde, steht hier. Was offen ist, steht unter „Offene Fragen" und muss vor dem Bau geklärt werden.

---

## 1. Ziel

Ein Operator betreibt Paseo auf einer dedizierten VM (ein Stack, ein Mensch). Agents sollen Git-Tokens, API-Keys und andere Zugangsdaten nutzen können, ohne dass diese als Klartextdateien im Agenten-Home liegen und ohne dass der Wert in den Chat oder den Modellkontext wandert.

Der Store ist **Vaultwarden** (self-hosted, Password-Manager-API). Nicht Bitwarden Secrets Manager.

## 2. Nicht-Ziel

- Kein allgemeiner Secret-Store, der Werte dauerhaft im Plugin hält.
- Kein Ersatz für Docker-Secrets im Compose-Stack. Das ist eine separate Ebene (`Paseo/secrets/`).
- Keine SSH-Signatur über einen Agent-Socket. Bitwardens SSH-Agent ist eine Desktop-Funktion; über die API gibt es sie nicht. Wer SSH-Keys braucht, bekommt sie als kurzlebige Datei (gleiche Grenze wie `secure-input`).
- Keine Multi-User-Verwaltung. Ein Vaultwarden-User pro VM, eine Collection.

## 3. Der harte technische Rahmen

Vaultwarden ist Ende-zu-Ende-verschlüsselt. Der Server speichert nur Chiffrat; jeder Client entschlüsselt lokal mit dem Schlüssel aus dem Master-Passwort. Daraus folgt für den Bau:

- `bw login --apikey` **ersetzt nur den Login**, nicht das Entsperren. Danach kommt immer `bw unlock`.
- Es gibt bei Vaultwarden **keinen** Service-Account ohne Master-Passwort. Secrets Manager (`bws`) existiert dort nicht.
- Eine entsperrte Handy- oder Desktop-App hilft dem Daemon nicht. Der Daemon braucht seinen eigenen Unlock.
- `BW_SESSION` (Rückgabe von `bw unlock --raw`) läuft serverseitig **nicht** ab. Die TTL ist reine Client-Entscheidung: das Plugin vergisst den Schlüssel.
- Nach dem Unlock kann `bw` **jedes** Item lesen, das der Vaultwarden-User sehen darf. Die harte Grenze ist deshalb die **Collection**, nicht das Plugin.

## 4. Entscheidungen aus der Planungsrunde

| Thema | Entscheidung |
| --- | --- |
| Store | Vaultwarden, Password-Manager-API, Client `bw` |
| Unlock | **Mensch gibt das Master-Passwort ein.** Kein Passwort in einer Datei, kein Auto-Unlock beim Start |
| Session | im Speicher des Daemon-Prozesses, TTL in Minuten, Standard 30 |
| „Merken" | optionaler Schalter, Default aus; Key als `0600`-Datei unter `<PASEO_HOME>/plugin-data/paseo-bitwarden/` (0.3.0) |
| Scope | eigener Vaultwarden-User pro VM, Mitglied einer Organization, Zugriff auf **eine** Collection |
| Allowlist | zusätzlich Item-Namen im Plugin; alles andere wird abgewiesen, bevor `bw` läuft |
| Ausgabe an den Agenten | **Pfad** zu einer 0600-Datei mit kurzer Lebensdauer, nie der Wert |
| Audit | jede Ausgabe als Zeile in `plugin-data/` (Zeit, Agent-ID, Item-Name) |
| Transport | `bw` als CLI, ein Prozess pro Aufruf. Kein `bw serve` |
| Passwort-Übergabe an `bw` | `--passwordenv`, **nie** `--password` (argv ist für jeden Prozess im Container sichtbar) |
| `bw`-Bezug | **Erst als Plugin-Abhängigkeit** (`@bitwarden/cli` in `dependencies`, Aufruf über `node node_modules/.../bw.js`). Kein Image-Umbau, solange das trägt. Nur wenn das scheitert, kommt `bw` ins Image |

## 5. Architektur

```text
Paseo-Daemon (uid 1000, Container)
├── Plugin-Server (index.server.ts)
│   ├── Session-Handle     BW_SESSION, im Speicher, TTL
│   ├── bw-Aufrufe         execCommand: bw unlock / bw get item / bw sync
│   ├── Allowlist          aus den Plugin-Settings
│   ├── Materialisierung   schreibt 0600-Datei nach /home/paseo/.cache/paseo-bitwarden/
│   └── Audit              plugin-data/audit.jsonl
└── Plugin-Client (index.client.tsx)
    ├── Settings-Screen    Server-URL, E-Mail, Collection-ID, Allowlist, TTL, Merken
    └── Unlock-Befehl      Command-Center/Slash-Command mit maskiertem Feld
```

Der Agent bekommt ein Tool `secret_get(name)` → Antwort `{ path, expiresAt }`. Der Wert steht in der Datei, nicht im Tool-Ergebnis.

## 6. Plugin-Settings

Mit `defineSettings` + `server.registerSettings` persistiert. Keine Secrets in den Settings — das Master-Passwort ist **nie** Teil des Settings-Dokuments.

| Key | Typ | Default | Zweck |
| --- | --- | --- | --- |
| `serverUrl` | string | – | Vaultwarden-Basis-URL, z. B. `https://vault.example.com` |
| `email` | string | – | Vaultwarden-User |
| `collectionId` | string | – | Die eine Collection, aus der gelesen werden darf |
| `envItems` | Record<string,string> | `{}` | Umgebungsvariable → Item-Name, beim Agent-Start gesetzt |
| `unlockTtlMinutes` | number | `30` | Lebensdauer des Session-Keys, `0` = bis zum Neustart |
| `rememberSession` | boolean | `false` | Session-Key als 0600-Datei im Daemon-Home ablegen |
| `fileTtlSeconds` | number | `300` | Lebensdauer der ausgegebenen Datei |

## 7. RPC-Verträge

Mit `defineRpc` in `shared/`, Handler in `index.server.ts`.

| RPC | Input | Output | Hinweis |
| --- | --- | --- | --- |
| `vault.unlock` | `{ masterPassword: string }` | `{ expiresAt }` | Passwort nur in diesem Call, nie geloggt, nie persistiert (außer `rememberSession`) |
| `vault.lock` | `{}` | `{ locked: true }` | Session verwerfen, Dateien löschen |
| `vault.status` | `{}` | `{ locked: boolean, expiresAt?: string, user?: string }` | Für die UI |
| `vault.test` | `{}` | `{ items: string[] }` | Prüft Login + Collection, listet Item-Namen (keine Werte) |

## 8. Agent-Tools

Mit `defineAgentTool` aus `@getpaseo/plugin/server`.

| Tool | Input | Output | Verhalten |
| --- | --- | --- | --- |
| `secret_get` | `{ name: string }` | `{ path, expiresAt }` | Nur Namen aus `allowedItems`. Sonst Fehler ohne Detail. Session muss entsperrt sein. |
| `secret_list` | `{}` | `{ names: string[] }` | Nur die Allowlist, keine Vault-Inhalte |
| `secret_lock` | `{}` | `{ locked: true }` | Damit ein Agent selbst aufräumen kann |

Regeln:

- Fehlertext enthält **nie** Item-Werte, nur Namen und Ursache (`locked`, `not_allowed`, `not_found`).
- Datei: `0600`, Verzeichnis `0700`, atomar schreiben (temp + rename, Symlink ersetzen).
- Beim Ablauf löscht ein Timer die Datei und den Key.

## 9. Ablauf eines Unlocks

1. Nutzer öffnet den Unlock-Befehl und tippt das Master-Passwort.
2. Client ruft `vault.unlock` per `useRpc()`.
3. Server: `bw config server <serverUrl>` einmalig, dann
   `bw login <email> --apikey` (mit `BW_CLIENTID`/`BW_CLIENTSECRET` aus den Settings, falls gesetzt) und
   `bw unlock --passwordenv BW_PASSWORD --raw`.
   Das Passwort geht als Env an den Prozess, nicht als Argument.
4. Der zurückgegebene Session-Key bleibt im Modulzustand, `expiresAt = now + TTL`.
5. Bei `rememberSession`: Key unter `plugin-data/session.json` mit `0600` ablegen und beim Prozessstart prüfen, ob er noch lesbar ist (`bw unlock --check`).

## 10. Ablauf eines `secret_get`

1. `locked` → Fehler `locked`.
2. `name` nicht in `allowedItems` → Fehler `not_allowed`.
3. `bw get item "<name>" --session "$BW_SESSION" --raw` → JSON.
4. Wert aus `login.password`. Custom Fields werden nicht gelesen (Entscheidung vor Schnitt 2).
5. Datei schreiben, Pfad zurückgeben, Audit-Zeile schreiben.

Wichtig: `bw` cacht das Vault lokal als Chiffrat (`~/.config/Bitwarden CLI/`). Das ist unkritisch, solange die Collection-Grenze stimmt.

## 11. Umsetzungsschnitte

### Schnitt 1 — Gerüst und Unlock

- `paseo plugin init /home/agent/repos/paseo-bitwarden` (erzeugt `paseo-plugin.json`, `package.json`, `tsconfig.json`, `index.client.tsx`, `index.server.ts`, `shared/`, `client/`).
- Settings-Screen mit den Feldern aus Abschnitt 6.
- `vault.unlock`, `vault.lock`, `vault.status`, `vault.test`.
- Session im Speicher + TTL-Timer.
- Akzeptanz: gegen eine echte Vaultwarden-Instanz entsperren, `vault.test` listet Item-Namen der Collection, nach TTL ist `vault.status` wieder `locked`.

### Schnitt 2 — Ausgabe und Audit — **gebaut**

- `secret_get`, `secret_list`, `secret_lock`.
- Datei-Materialisierung mit `fileTtlSeconds`, atomar, `0600`.
- Audit als `plugin-data/audit.jsonl`.
- Akzeptanz: Tool liefert nur den Pfad; ein nicht erlaubter Name schlägt fehl; nach Ablauf ist die Datei weg; die Audit-Zeile existiert.

### Schnitt 3 — Komfort

- ~~`rememberSession` mit Restart-Prüfung~~ — verworfen.
- ~~Git-Credential-Helper im Paseo-Image~~ — in 0.6.0 ohne Image-Umbau gebaut: lokaler Endpoint im Plugin, Helper-Skript im Plugin-Datenverzeichnis, Auslieferung per `GIT_CONFIG_*` an den Agenten. Siehe §17.10.
- Zweiter Backend-Pfad nur wenn nötig; der Name `paseo-bitwarden` bleibt.

## 12. Testplan

1. `paseo plugin init`, `npm install`, `npm run typecheck`.
2. `paseo plugin install /home/agent/repos/paseo-bitwarden --id paseo-bitwarden` gegen einen lokalen Daemon.
3. Plugins müssen global aktiv sein: `paseo daemon config set pluginsEnabled true` + `paseo reload`. Im Container-Stack setzt das der Entrypoint bereits.
4. Vaultwarden-Testinstanz: ein User, eine Organization, eine Collection, zwei Items (`git-token`, `test-key`).
5. Fälle: falsches Passwort, TTL-Ablauf, Item außerhalb der Allowlist, Item in einer zweiten Collection (muss unsichtbar sein), Server nicht erreichbar.
6. Negativtest: Tool-Ergebnis und Logs dürfen den Wert nicht enthalten — `paseo plugin logs <id>` prüfen.

## 13. Veröffentlichung

- Eigenes Git-Repository, `paseo plugin init`-Layout, `paseo-plugin.json` mit `id`, `name`, `version`.
- Registry: `https://paseo.sh/plugins` über `https://github.com/getpaseo/plugins/issues/new?template=submit-plugin.yml`, danach `paseo plugin add <author>/<name>`.
- Vor dem Einreichen: `README.md`, `OVERVIEW.md`, Lizenz MIT, und die Angaben, die die Registry verlangt (Datenflüsse, was das Plugin im Netz tut).

## 14. Offene Fragen an den Operator

1. Vaultwarden bestätigt (kein Bitwarden SM). Sind **Organisationen und Collections** in der Instanz aktiviert?
2. ~~`login.password`, Custom Field oder beides?~~ Beantwortet: nur `login.password`.
3. Standard-TTL: 30 Minuten oder länger?
4. „Merken" standardmäßig aus? Beantwortet: erst verworfen, auf Wunsch des Operators in 0.3.0 wieder eingebaut, Default aus.
5. Welche Items gehören in die erste Allowlist? (Vorschlag: `git-token`, `deepseek-key`)
6. ~~Schreiben oder nur lesen?~~ Beantwortet: nur lesen.

## 14a. Warum kein Bitwarden-SDK

`@bitwarden/sdk-napi` ist **Secrets-Manager-only** (Beta). Es deckt den Password-Manager-Pfad nicht ab, also weder `login` noch `unlock` gegen Vaultwarden. Damit bleibt als programmatischer Weg nur `@bitwarden/cli` (Node, per npm installierbar) oder eine eigene Implementierung der Bitwarden-Crypto — Letzteres ist nicht vertretbar.

Plugin-Abhängigkeiten sind erlaubt: Laufzeitbibliotheken gehören in `dependencies`, Paseo liefert nur SDK, React, React Native, TanStack Query und Zod. Die Registry verlangt für die Einreichung einen Lock mit exakten Versionen.

## 15. Referenzen

- Plugin-Skill: `/home/agent/.agents/skills/paseo-plugin/SKILL.md`
- Kontrakt: `https://paseo.sh/llms.txt`, dann `docs/plugins.md`, `docs/plugins/reference.md`, `docs/plugins/hooks.md` (Agent-Tools), `docs/plugins/publishing.md`
- Beispiele: `https://github.com/getpaseo/paseo/tree/main/plugin-examples`
- Ein bereits gebautes Plugin im gleichen Haus als Vorlage: `/home/agent/repos/paseo-deepseek-peak`
- Bitwarden CLI: `bw login --apikey`, `bw unlock --passwordenv`, `bw get item <id|name> --raw`, `bw sync`
- Verwandte Plugins zum Abgucken: `dutchakdev/secure-input` (Datei-Ausgabe, Skill-Text), `grigoreo-fox/blind-secrets` (Karten-UX), `yuruiz/secrets` (1Password Connect als Vorbild für einen externen Store)

## 16. Grenzen, die dokumentiert bleiben müssen

- Nach dem Unlock kann jeder Prozess im Container mit dem Session-Key das ganze sichtbare Vault lesen. Das Plugin verhindert das nicht und soll es nicht vortäuschen.
- Die README muss das schreiben. Wer Sicherheit gegen den Agenten selbst will, braucht eine andere uid oder einen anderen Container, nicht dieses Plugin.

## 17. Bauprotokoll

### 17.1 Stand

Schnitt 1 und 2 gebaut, typechecked und gegen eine echte Vaultwarden-Instanz getestet (Vaultwarden 1.37.5, `@bitwarden/cli` 2026.11.1, Paseo 0.18.1). Schnitt 3 ist offen.

`requirements.paseo` steht auf `>=0.18.0`. Gegenprobe: `npm run typecheck` läuft mit `@getpaseo/plugin` 0.18.0 fehlerfrei; alles Genutzte (Settings, Settings-Screen, RPCs, `defineAgentTool`, `agent.open.before`) gibt es in 0.18.0.

### 17.2 Korrekturen am Plan (Doku und Realität schlagen den Plan)

1. **HTTPS ist Pflicht.** `@bitwarden/cli` 2026.x lehnt jede `http://`-Server-URL ab (`Insecure URL not allowed`). `serverUrl` in §6 muss HTTPS sein. Das Plugin prüft das vor dem ersten `bw`-Aufruf und antwortet `https_required`.
2. **`bw config server` nur bei Abweichung.** Die CLI verweigert den Aufruf, solange ein Konto eingeloggt ist (`Logout required before server config update`). Der Handler liest deshalb zuerst `bw status`, setzt die URL nur, wenn sie abweicht (mit vorherigem Logout), und loggt nur ein, wenn niemand eingeloggt ist.
3. **Das Plugin-Verzeichnis ist im Server-Bundle nicht ableitbar.** Paseo bundelt Server-Code als CJS in den Daemon-Prozess; `import.meta.url`, `__dirname` und `process.cwd()` zeigen nicht auf das Plugin-Verzeichnis. Der Pfad zu `node_modules/@bitwarden/cli/build/bw.js` kommt aus `PASEO_HOME/config.json` (Eintrag, dessen `package.json` `paseo-bitwarden` heißt). §4/§9 bleiben inhaltlich richtig; nur die Pfadauflösung ist zusätzlich nötig.
4. **`version` kennt das Manifest nicht.** Paseo ignoriert unbekannte Felder in `paseo-plugin.json`; die Version steht in `package.json`. Beide tragen `0.1.0`.
5. **`plugin-data/` ist kein Paseo-Konzept.** Einstellungen liegen unter `<daemon home>/plugin-settings/<plugin-id>/`. Für Schnitt 2 (Audit, ggf. Session-Merken) muss ein Ablageort entschieden werden; Vorschlag: `materializeDir` aus den Settings, Audit daneben.
6. **Testinstanz: Registrierung.** Vaultwarden 1.37 registriert über `/identity/accounts/register/send-verification-email` + `/identity/accounts/register/finish` (neues `masterPasswordAuthentication`/`masterPasswordUnlock`-Format). Der 2026er-CLI braucht zusätzlich ein Nutzer-Schlüsselpaar (`keys` in der Registrierung), sonst bricht der Login mit „Account cryptographic state is required“ ab. Betrifft nur den Testaufbau, nicht das Plugin.

### 17.3 Testprotokoll Schnitt 1

Aufbau: Vaultwarden 1.37.5 als Wegwerf-Container (`SIGNUPS_ALLOWED=true`), ein User, eine Organisation, eine Collection `paseo-bitwarden`, Items `git-token` und `test-key`; eigener lokaler Paseo-Daemon (0.18.1) mit `NODE_EXTRA_CA_CERTS` auf einen TLS-Proxy vor Vaultwarden (Wegwerf-CA), Plugin aus dem Repo installiert, RPCs über den Daemon aufgerufen.

| Fall | Ergebnis |
| --- | --- |
| falsches Master-Passwort | `auth_failed`, Status bleibt `locked` |
| richtiges Master-Passwort | `{ expiresAt }`, Status `unlocked` mit `user` |
| `vault.test` | `["git-token", "test-key"]`, nur Namen |
| `vault.lock` danach `vault.status` | `locked` |
| `vault.test` bei gesperrter Session | `locked` |
| TTL 1 Minute | nach 62 s wieder `locked` |
| `http://`-Server-URL | `https_required` |
| Server nicht erreichbar | `unreachable` |
| leere Konfiguration | `not_configured` |
| Prozessliste während drei Unlocks | `bw.js unlock --passwordenv`, Passwort in 0 von 106 Samples in argv |
| `paseo plugin logs` und Daemon-Log | weder Master-Passwort noch Item-Wert |
| Settings-Dokument | kein Secret |

### 17.4 Offene Fragen nach Schnitt 1

- §14.2 (Wert aus `login.password` oder benanntem Custom Field) blockiert Schnitt 2.
- §14.5 Allowlist-Inhalt; im Test `git-token` und `test-key`, Vorschlag aus der Planungsrunde bleibt `git-token`, `deepseek-key`.
- §14.6 nur lesen: durch den Zuschnitt bestätigt, die Tools aus Schnitt 2 lesen nur.
- §14.1 Organisation und Collections: in der Testinstanz angelegt, Vaultwarden 1.37 kann das per API.
- Neu: Ablageort für Audit und ein eventuelles Session-Merken (§17.2 Punkt 5).

### 17.5 Schnitt 2: Entscheidungen und Testprotokoll

Entscheidungen des Operators vor dem Bau:

1. **Wertquelle:** nur `login.password`. Ein fehlendes oder leeres Passwort ist `no_value`; Custom Fields werden bewusst nicht gelesen.
2. **Audit-Ablage:** `<PASEO_HOME>/plugin-data/paseo-bitwarden/audit.jsonl`, eine JSON-Zeile je Ausgabe mit `time`, `agentId`, `item`. Kein Wert, kein Dateipfad. Schlägt der Audit-Schreibvorgang fehl, wird die Datei wieder gelöscht und der Aufruf schlägt fehl.
3. **`rememberSession`:** verworfen. Der Session-Key bleibt ausschließlich im Speicher, das Feld ist aus dem Settings-Schema entfernt (zod strippt es aus alten Dokumenten, keine Migration nötig).

Umsetzung: `secret_get`, `secret_list`, `secret_lock` als `defineAgentTool`, angehängt über `agent.open.before` (nur wenn der Daemon `daemon.mcp.injectIntoAgents` aktiviert hat). Datei: Verzeichnis `0700`, Datei `0600`, temp + `rename`, `~` wird aufgelöst, Dateiname `<bereinigter Name>-<4 Byte hex>`, Timer löscht nach `fileTtlSeconds`; `vault.lock` und der Agent-Tool-Aufruf `secret_lock` löschen alle noch offenen Dateien.

Testprotokoll (echter Agent-Turn im Test-Daemon, Provider pi/deepseek-flash, drei Items, `allowedItems = ["git-token","test-key"]`):

| Fall | Ergebnis |
| --- | --- |
| `secret_get("git-token")` | Tool-Ergebnis enthält nur `path` und `expiresAt`; Datei `0600`, Verzeichnis `0700`, Inhalt exakt der Vault-Wert |
| `secret_get("forbidden-key")` | `isError: true`, Text `not_allowed`, kein `bw`-Aufruf, keine Audit-Zeile |
| `secret_list` | `["git-token","test-key"]`, keine Vault-Inhalte |
| Datei-Lebensdauer 3 s | Datei nach 6 s weg |
| `secret_lock` | Session `locked`, Verzeichnis leer |
| `secret_get` bei gesperrter Session | `locked` |
| Audit | drei Zeilen mit Zeit, echter Agent-ID, Item-Name |
| Logs und Transkripte | kein Item-Wert, kein Master-Passwort |

### 17.6 Schnitt „Komfort" (0.3.0): Entscheidungen und Testprotokoll

Auf Wunsch des Operators nach Schnitt 2:

1. **`rememberSession` wieder eingebaut.** Schalter im Settings-Screen, Default aus. Der Key liegt als `0600`-Datei unter `<PASEO_HOME>/plugin-data/paseo-bitwarden/session.json`. Beim Plugin-Start wird er mit `bw unlock --check` geprüft und nur dann übernommen. Ausschalten, `vault.lock` und der Ablauf der Lebensdauer löschen die Datei.
2. **`unlockTtlMinutes` 0 = unbegrenzt.** Kein Timer, `expiresAt` fehlt in `vault.unlock`/`vault.status`; die Session hält bis zum Neustart (oder bis zum Wiederherstellen aus der Datei). Default bleibt 30, das Feld zeigt den Default als Platzhalter.
3. **Unlock-Oberfläche.** Der Unlock-Block ist aus dem Settings-Screen in `client/unlock-panel.tsx` gewandert und erscheint zusätzlich in einem Popover über die Sidebar-Zeile **Bitwarden** (`addSidebarFooterItem` + `openPopover`). Ein Command-Center-Eintrag „Bitwarden: unlock vault" öffnet den Settings-Screen. Ein automatisches Popup beim Tool-Aufruf gibt es nicht: Paseo hat keinen Kanal vom Tool zum Menschen; der Agent liest `locked` und fragt im Chat.
4. **„File lifetime"** ist die Zeit, in der der Wert als Klartextdatei auf der Platte liegt. Danach löscht der Timer die Datei; Sperren löscht sie sofort. Default 300 s (fünf Minuten): lang genug für Agent-Züge und einen Push, kurz genug für eine überschaubare Klartext-Spur.

Testprotokoll (echter Test-Daemon, echte Vaultwarden-Instanz):

| Fall | Ergebnis |
| --- | --- |
| TTL 0 | `vault.unlock` liefert `{}`, Status ohne `expiresAt` |
| Remember aus | keine `session.json` |
| Remember an | Datei `0600`, danach Plugin-Reload → Status weiterhin `unlocked` (`bw unlock --check`) |
| Remember aus | Datei gelöscht |
| TTL 1 + Remember | Datei vorhanden, nach 62 s Status `locked` und Datei weg |
| `vault.lock` | Datei weg, Status `locked` |
| `secret_get` nach Reload | funktioniert ohne erneute Passworteingabe, Datei `0600` |
| Plugin-Datenverzeichnis | kein Item-Wert, kein Master-Passwort |

### 17.7 Namensgebung und nächster Schritt

Der Name bleibt **Bitwarden Secrets**, die ID `paseo-bitwarden`. Der Client und die API sind Bitwardens, Vaultwarden ist ein Server dafür. Beschreibung, README und OVERVIEW nennen beide, weil beides geht; Vaultwarden ist das getestete Ziel. Bitwarden-Cloud funktioniert nur ohne Zwei-Faktor und ohne Device-Verification (der Aufruf kennt kein `--method`/`--code`).

Geplanter nächster Schritt für Modell-API-Keys: ein Mapping Item-Name → Umgebungsvariable, injiziert über `agent.open.before` (`request.env`). Dann muss ein Pi-Agent den Key nicht aus einer Datei lesen, sondern startet mit `DEEPSEEK_API_KEY` im Prozess. Voraussetzung: der Vault ist beim Agent-Start entsperrt; sonst startet der Agent ohne den Key und die Tools melden `locked`. Allowlist gilt unverändert. Noch nicht gebaut.

### 17.8 Umgebungsvariablen für Agenten (0.4.0)

Operator-Entscheidung: Modell-API-Keys sollen aus dem Vault kommen, ohne dass der Agent erst eine Datei lesen und exportieren muss. Deshalb liest das Plugin beim Agent-Start (`agent.open.before`) die Einträge aus `envItems`, holt sie in **einem** `bw list items`-Aufruf und legt sie in `request.env`. Das ist launch-only: Paseo speichert diese Umgebung nicht in der Agent-Konfiguration.

Regeln:

- Nur Items aus `allowedItems` werden injiziert; ein Mapping auf einen nicht erlaubten Namen wird still übersprungen.
- Nur Items der konfigurierten Collection; ein Name aus einer anderen Collection fehlt in der Map.
- Ist der Vault gesperrt, wird nichts injiziert, der Agent startet trotzdem, und die Tools melden `locked`. Kein Stacktrace im Log für diesen Normalfall.
- Werte werden nie geloggt, nie in den Tool-Ergebnissen geführt und nicht in der Agent-Konfiguration gespeichert.

Nebenwirkung: `secret_get` liest jetzt ebenfalls über `bw list items` und filtert auf die Collection. Ein Item aus einer anderen Collection ist damit `not_found`, auch wenn sein Name auf der Allowlist steht. Das entspricht §3 (die Collection ist die harte Grenze).

Testprotokoll (echter Test-Daemon, echte Vaultwarden-Instanz, drei Items: zwei in der Collection, eins im persönlichen Vault):

| Fall | Ergebnis |
| --- | --- |
| `envItems: { DEMO_TOKEN: "git-token" }`, Vault entsperrt | Agent sieht `DEMO_TOKEN` (Shell-Check `SET`), Wert nirgends im Transkript |
| Mapping auf einen Namen außerhalb der Allowlist | Variable fehlt (`MISSING`) |
| Vault gesperrt, neuer Agent | Agent startet, `DEMO_TOKEN` fehlt (`MISSING`), `secret_get` → `locked`, kein Stacktrace im Plugin-Log |
| `secret_get("personal-key")` (persönlicher Vault, Name auf der Allowlist) | `not_found` |
| Suche nach dem Wert im Test-Daemon-Home, Daemon-Log und Transkript | keine Treffer |

### 17.9 Sperr-Notification (0.5.0)

Ein echtes Popup ist mit Paseo nicht möglich: `agent.open.before` ist ein Hook mit 30-Sekunden-Limit und hat keinen Kanal zum Menschen. Umgesetzt ist deshalb der nächstliegende Weg:

- Beim Agent-Start, wenn `envItems` belegt ist und der Vault gesperrt ist, schickt das Plugin `server.notifications.send()` mit Tap-Ziel `{ type: "screen", screenId: "unlock" }`.
- Dafür gibt es einen eigenen Screen `unlock` (`addScreen`) mit dem Unlock-Panel; der Command-Center-Eintrag öffnet jetzt diesen Screen statt der Settings.
- Nur für `reason: "create" | "resume"`, nicht für Hintergrund- und History-Sessions. Ein fester Notification-Key `vault-locked` sorgt dafür, dass Paseo binnen 60 s dedupliziert — auch die kurzlebigen Sessions für Titel- und Commit-Generierung lösen keine zweite Notification aus.
- Nach dem Unlock gilt: der laufende Agent behält seine Umgebung. Der nächste Agent (oder ein neu gestarteter) bekommt die Keys. `secret_get` funktioniert sofort.

Testprotokoll (Test-Daemon, Vault gesperrt, `envItems` gesetzt):

| Fall | Ergebnis |
| --- | --- |
| Agent wird gestartet | genau eine Notification (`sent`), Tap-Ziel `unlock` |
| Session für Metadaten-Generierung | keine zweite Notification (`deduplicated`) |
| `envItems` leer | keine Notification |
| Plugin-Log | nur `sent`-Zeilen, kein Stacktrace, keine Werte |

### 17.10 Git-Credential-Helper (0.6.0)

Der Plan sah einen Helper im Paseo-Image und ein Change in `docker-templates` vor. Das ist nicht nötig:

- Das Plugin schreibt `git-credential-paseo` (Node, 0700) nach `<PASEO_HOME>/plugin-data/paseo-bitwarden/` und schreibt das Token (`0600`) daneben.
- Es lauscht auf `127.0.0.1:8787` (`PASEO_BITWARDEN_HELPER_PORT` überschreibt). `GET /git-credential?host=…` verlangt `Authorization: Bearer <token>` und antwortet mit `{ username, password }` des gemappten Items. Fehler: 401 ohne Token, 403 wenn das Item nicht auf der Allowlist steht, 404 unbekannter Host oder Item ohne Passwort, 423 bei gesperrtem Vault.
- Beim Agent-Start injiziert der Hook `GIT_CONFIG_COUNT=1`, `GIT_CONFIG_KEY_0=credential.helper`, `GIT_CONFIG_VALUE_0=<Skriptpfad>` — aber nur, wenn `gitCredentialItems` belegt ist und der Vault offen ist. Kein Eingriff in `.gitconfig`, kein Image-Change.
- Zuordnung: `gitCredentialItems` (Host → Item), ein Feld im Settings-Screen. Ist kein Host gemappt, bekommt der Agent keine Git-Konfiguration.

Grenzen: nur innerhalb von Paseo-Agenten (kein globales `.gitconfig`), nur `http(s)`, und wer das Token lesen kann, kann gemappte Git-Credentials per Host abholen. Allowlist und Collection gelten weiter.

Testprotokoll (Test-Daemon, echte Vaultwarden-Instanz):

| Fall | Ergebnis |
| --- | --- |
| Endpoint mit Token, gemappter Host | 200 `{ "username": "git", "password": … }` |
| ohne Token / unbekannter Host / Item nicht erlaubt | 401 / 404 / 403 |
| `git credential fill` im Agenten | `username` + `password` aus dem Vault, `credential.helper` = Skriptpfad |
| Vault gesperrt | Endpoint 423, `git credential fill` exit 128 ohne Credentials |
| Hilfsdateien | Skript 0700, Token 0600 |

### 17.11 API-Key-Login (0.7.0)

Optionaler Schalter `useApiKeyLogin`. Ist er an, macht das Plugin `bw login --apikey --raw` statt `bw login <email> --passwordenv`. Die Zugangsdaten kommen aus `BW_CLIENTID` und `BW_CLIENTSECRET` in der Umgebung des Daemons (also aus einem Docker-Secret, nicht aus den Settings: das Settings-Dokument bleibt secretfrei). Fehlen beide, antwortet `unlock` mit `api_key_missing`.

Wichtig, was der API-Key **nicht** löst: `bw unlock` braucht weiterhin das Master-Passwort, weil das Vault Ende-zu-Ende verschlüsselt ist. Ein Konto ganz ohne Master-Passwort (SSO-only) kann die CLI nicht entsperren — weder mit noch ohne API-Key. Der Nutzen ist der übersprungene Zwei-Schritt-Login.

Testprotokoll (Test-Daemon, echte Vaultwarden-Instanz mit API-Key aus `/api/accounts/api-key`):

| Fall | Ergebnis |
| --- | --- |
| `useApiKeyLogin` an, keine `BW_CLIENT*`-Variablen | `api_key_missing` |
| falsches `BW_CLIENTSECRET`, richtiges Master-Passwort | `auth_failed` (beweist, dass der API-Key-Pfad läuft) |
| richtiges Paar | `vault.unlock` liefert `expiresAt`, `vault.test` listet die Collection |

### 17.12 Live-Status (0.8.0)

`vault.status.changed` ist eine Plugin-Subscription (`defineSubscription`). Der Handler ist **nicht** async: ein aufgelöstes Promise schließt die Subscription nach dem ersten Push (Doku: „When it returns a promise, settling the promise closes the subscription"). Er pusht den Initialstatus und registriert einen Listener; `session`-Änderungen (Unlock, Lock, Ablauf, Wiederherstellung) rufen `emitStatus()`.

Anzeige:

- Sidebar-Zeile **Bitwarden** mit farbigem Punkt (grün offen, rot gesperrt, grau unbekannt).
- Composer-Pill über dem Eingabefeld (neben dem DeepSeek-Chip): „locked"/„unlocked", Druck öffnet das Unlock-Panel als Sheet. Der Punkt in der Sidebar bleibt.
- Kein Polling: ein Abruf beim Start, danach Push.

Test: Subscription über `observePluginRpc` geöffnet, Initialevent `{locked:true}`, nach `vault.lock` ein zweites Event, Subscription bleibt offen (vorher schloss sie sich, weil der Handler async war).

### 17.13 Korrekturen nach dem ersten UI-Blick (0.9.0)

- **`materializeDir` entfernt.** Der Pfad ist fest `~/.cache/paseo-bitwarden`; ein konfigurierbarer Ablageort für Klartextdateien war eine Einladung, ihn irgendwohin zu legen. Zod strippt das alte Feld aus gespeicherten Dokumenten.
- **Status-Chip war am falschen Platz.** `addComposerItem` rendert in der Steuerzeile unter dem Eingabefeld („Bitwarden not set up" neben dem Modell-Picker). Ersetzt durch eine **Composer-Pill** (`addComposerPill`) über dem Eingabefeld, wo auch der DeepSeek-Chip sitzt: farbiger Punkt plus „locked"/„unlocked", Druck öffnet das kompakte Unlock-Panel als Sheet. Die Pill folgt allen Agenten über `paseo.agents.list({ subscribe })` und aktualisiert Titel, Label und Icon bei jedem Status-Event; Hintergrund-Agenten bekommen keine.
- Der Schalter `showStatusChip` entfällt damit; die Pill ist immer da.

### 17.14 Interface-Schalter (0.10.0)

Drei Felder, damit die Anzeige nicht aufgezwungen ist:

- `showPill` (Default `true`) blendet die Composer-Pill aus (`visible: false`, kein Layoutplatz).
- `showSidebarItem` (Default `true`) blendet die Sidebar-Zeile aus (Komponente rendert `null`).
- `pillLabel` (Default `""`) ersetzt „vault locked"/„vault unlocked" durch einen festen Text; leer heißt zustandsabhängig. Der farbige Punkt bleibt in jedem Fall der Statusträger.

Die Pill liest diese Werte über `settingsRpc(vault.id).read` beim Start, bei jedem Status-Event und alle 20 s; die Sidebar-Zeile nutzt `useSettings` und reagiert sofort.

### 17.15 API-Key ohne Docker (0.11.0)

Das Plugin soll ohne den Docker-Stack funktionieren, also darf die einzige Credential-Quelle nicht die Container-Umgebung sein. Neu:

- `vault.credentials.status` → `{ configured }`, `vault.credentials.set { clientId, clientSecret }`, `vault.credentials.clear`. Der Wert wird nie zurückgegeben.
- Ablage: `<PASEO_HOME>/plugin-data/paseo-bitwarden/credentials.json`, `0600`. Quelle der Wahrheit bleibt die Umgebung: Sind `BW_CLIENTID`/`BW_CLIENTSECRET` gesetzt, gewinnen sie; sonst die Datei. Ist beides leer, `api_key_missing` — und zwar erst beim Login, nicht schon beim Unlock, wenn bereits eingeloggt.
- Der Settings-Screen zeigt zwei maskierte Felder und „Save API key"/„Remove", sobald der API-Key-Schalter an ist. Der Wert landet nie im Settings-Dokument.

Testprotokoll (Test-Daemon, kein Vaultwarden nötig):

| Fall | Ergebnis |
| --- | --- |
| Status ohne Datei | `{configured:false}` |
| `vault.unlock` ohne Credentials | `api_key_missing` |
| `vault.credentials.set` | Datei `0600` mit `clientId`/`clientSecret` |
| `vault.unlock` mit Datei, Server tot | `unreachable` (Credentials wurden gefunden, Login lief) |
| `vault.credentials.clear` | Datei weg, `configured:false`, danach wieder `api_key_missing` |

### 17.16 Mapping-Tabellen und Workspace-Overrides (0.12.0)

- Die Komma-Felder für Environment-Variablen und Git-Hosts sind durch eine Tabellen-UI ersetzt (`client/mapping-editor.tsx`): eine Zeile pro Mapping mit zwei Eingabefeldern und Entfernen, darunter „Add". Das Settings-Format bleibt `Record<string,string>`.
- Neu: `projectOverrides: Record<projectId, { envItems, gitCredentialItems }>`. Ein Project-Eintrag wird über die Defaults gemergt (pro Schlüssel), die Allowlist bleibt global und ist die harte Grenze — ein Project kann nur umbiegen oder ergänzen, nie etwas außerhalb der Allowlist erreichen.
- Die Tabellen editieren den Scope, den **Mappings for** auswählt („All projects" = Defaults). Der Hook löst `request.workspaceId` über `paseo.workspaces.list()` in eine `projectId` auf (nur wenn Overrides existieren) und wendet `effectiveMappings(values, projectId)` an; der Git-Helper bekommt die Projekt-ID über `PASEO_BITWARDEN_PROJECT`. Ein Worktree erbt damit den Eintrag seines Repos.
- Die Auswahl listet nur `projectKind === "git"` und dedupliziert nach `projectId`; Paseos Ad-hoc-Projekt (`agent`, `/home/agent`, „General") erscheint nicht.
- Warnzeile unter Access, wenn ein Mapping (irgendein Scope) auf ein Item außerhalb der Allowlist zeigt.

Test: `effectiveMappings` als reine Funktion (Defaults unverändert, Workspace ersetzt einen Schlüssel und behält die übrigen Defaults, Workspace ergänzt einen Host, unbekannter Workspace nutzt Defaults) — 5/5 grün. Test-Daemon mit `workspaceOverrides` im Settings-Dokument: Plugin lädt, Agent startet, Notification bei gesperrtem Vault, keine Plugin-Fehler.

### 17.14a Nachbesserungen am Settings-Screen (0.14.0)

- **Kein Save-Knopf.** Jede Änderung schreibt nach 700 ms Ruhe automatisch, mit der jeweils aktuellen Revision; beim Verlassen des Screens wird ein ausstehender Stand sofort geschrieben. Fehlgeschlagene Schreibvorgänge zeigen eine Warnzeile.
- **Projektliste vollständig.** Statt aus `workspaces.list()` (nur Projekte mit Workspace) kommen die Projekte aus `projects.list()`; gefiltert auf `projectKind === "git"`, sortiert nach Anzeigename. Damit erscheinen auch postgres, redis, erpnext usw.

### 17.17 Mappings sind die Allowlist (0.15.0)

`allowedItems` ist entfallen. Die Allowlist wird aus den Mappings abgeleitet (`allowedItemsOf`: alle Item-Namen aus `envItems`, `gitCredentialItems` und den Projekt-Overrides, dedupliziert). Damit muss ein Item nur noch an einer Stelle eingetragen werden.

- `secret_get` prüft weiterhin **vor** jedem `bw`-Aufruf, ob der Name in dieser abgeleiteten Menge liegt (`not_allowed` sonst) — die Zusage aus AGENTS.md bleibt bestehen, nur die Quelle ist eine andere.
- `secret_list` liefert genau diese Menge.
- Die Warnzeile „nicht auf der Allowlist" entfällt, weil der Fall nicht mehr eintreten kann.
- Migration: Ein gespeichertes `allowedItems` wird von zod verworfen. Wer vorher nur die Liste gepflegt und nichts gemappt hatte, muss die Items jetzt in einer Mapping-Tabelle eintragen; sonst antwortet `secret_get` mit `not_allowed`.

### 17.18 Draft-Chip, Icon, Registry-Vorbereitung (0.16.0)

- **Draft- und New-Workspace-Composer hatten keine Anzeige**: `addComposerPill` braucht eine Agent-ID, ein Entwurf hat keine. Dafür gibt es jetzt `client/vault-chip.tsx` als `addComposerItem`: im Agent-Composer rendert er nichts (dort steht die Pill), im Entwurf zeigt er Punkt + Label und öffnet das Unlock-Panel in einem `Modal`.
- **Icon**: eigenes, generiertes PNG (`assets/icon.png`, 512×512, Schloss auf dunklem Feld). Nicht das Bitwarden- oder Vaultwarden-Logo — Markenrechte, und ein fremdes Logo im Listing suggeriert Zugehörigkeit.
- **Registry**: `icon` im Manifest, `LICENSE` (MIT), `assets/` und `LICENSE` in `files`, `build: npm ci --omit=dev --ignore-scripts` für Git-Installationen, CLI-Suche akzeptiert gescopte Paketnamen. Screenshots müssen noch als Dateien ins Repo.

