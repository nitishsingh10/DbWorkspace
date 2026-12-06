<div align="center">
  <img src="./src/assets/logo.png" alt="DbWorkspace Logo" width="88" height="88" />
  <h1>DbWorkspace</h1>
  <p><strong>Free, open-source universal database studio for learning & everyday SQL / NoSQL.</strong></p>
  <p>Zero-setup local databases (MySQL, PostgreSQL, MongoDB, SQLite, DuckDB, Redis) plus remote server connections — in one clean desktop workspace.</p>
  <p>
    <a href="https://github.com/nitishsingh10/DbWorkspace/releases/latest"><strong>Download Latest Release</strong></a> •
    <a href="#features">Features</a> •
    <a href="#local-storage">Local Storage</a> •
    <a href="#development">Build From Source</a>
  </p>
</div>

---

## Features

- **Zero-Install Local Engines**: Start practicing SQL, NoSQL, analytical queries, and key-value commands immediately without installing database servers:
  - **MySQL 9.7 (Inbuilt)**, **PostgreSQL 19 / PGlite (Inbuilt)**, **MongoDB Document Store (Inbuilt)**
  - **Others**: **SQLite**, **DuckDB**, **Redis / KV (Inbuilt)**
- **Remote Server Support**: Connect to external **MySQL**, **MariaDB**, **PostgreSQL**, **MongoDB**, **SQL Server**, **SQLite**, and **Redis** instances.
- **Clean Multi-Window Studio**: Open multiple query editors, table grids, schema designers, and interactive ER diagrams side by side or detach panels into separate windows.
- **Table Data & Structure Toggle**: Browse, filter, edit, insert, and export table rows or alter columns, indexes, foreign keys, and triggers inside a unified view.
- **Views, Functions & Stored Procedures**: Syntax-highlighted editor (`⌘+Enter` to run) with interactive routine execution and multi-statement `DELIMITER` / `$$` support.
- **Custom Themes**: Pick curated dark/light presets (*Midnight Charcoal*, *Crisp Paper*, *Nordic Slate*, *Tokyo Ink*, *Warm Espresso*, *Soft Sage*) or customize every color, corner style, density, and SQL font size.
- **Built-in Updates**: Checks GitHub Releases on startup (toggleable) or anytime via the **About & Updates** button.

## Download & Install

Grab the installer for your OS from the **[Latest Releases](https://github.com/nitishsingh10/DbWorkspace/releases/latest)** page:

- **macOS (Apple Silicon & Intel)**: `.dmg`
- **Windows (x64)**: `.exe` / `.msi`
- **Linux (x64)**: `.AppImage` / `.deb`

> **First launch note (unsigned open-source builds):**
> - **macOS**: If Gatekeeper warns on first open, right-click `DbWorkspace.app` → **Open** (or allow via *System Settings → Privacy & Security → Open Anyway*).
> - **Windows**: Click **More info → Run anyway** in Microsoft Defender SmartScreen.

## Local Storage

All connection profiles, ER diagrams, theme preferences, and inbuilt local database files stay strictly on your machine:

- **macOS**: `~/Library/Application Support/com.nitishsingh.dbworkspace/embedded_dbs/`
- **Windows**: `%APPDATA%\com.nitishsingh.dbworkspace\embedded_dbs\`
- **Linux**: `~/.local/share/com.nitishsingh.dbworkspace/embedded_dbs/`

## Development

### Prerequisites
- **Node.js 22+** (Node 24 recommended for native `node:sqlite`)
- **pnpm 10+**
- **Rust toolchain** (only needed for building Tauri desktop bundles)

### Run Locally (Web + Local Engine Server)
```bash
pnpm install
pnpm dev
```
This launches the local Node database engine server on `127.0.0.1:4310` and the UI on `http://localhost:1420/`.

### Build Standalone Desktop Installer
```bash
pnpm build:desktop
```

## Publishing a New Update (Maintainers)

1. Generate your Tauri updater keypair once:
   ```bash
   pnpm tauri signer generate -w ~/.tauri/dbworkspace.key
   ```
   Put your public key into `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`) and add the private key to GitHub Repository Secrets as `TAURI_SIGNING_PRIVATE_KEY` (plus `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if password-protected).
2. Bump `"version"` consistently in `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`.
3. Tag and push to trigger GitHub Actions multi-OS builds & `latest.json` updater generation:
   ```bash
   git tag v0.1.0
   git push origin main v0.1.0
   ```

## License

Released under the [MIT License](./LICENSE).
