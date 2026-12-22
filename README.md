<div align="center">
  <img src="./src/assets/logo.png" alt="DbWorkspace Logo" width="88" height="88" />
  <h1>DbWorkspace</h1>
  <p><strong>Free, open-source universal database studio for learning &amp; local development.</strong></p>
  <p>Download and run real MySQL, PostgreSQL, MongoDB, and Redis server processes in the background with real ports and connection URLs — or connect to Docker and remote databases.</p>
  <p>
    <a href="https://github.com/nitishsingh10/DbWorkspace/releases/latest"><strong>Download Latest Release</strong></a> •
    <a href="#features">Features</a> •
    <a href="#local-storage">Local Storage</a> •
    <a href="#development">Build From Source</a>
  </p>
</div>

---

## Features

- **Real Background Database Servers (Download Inside App)**:
  - **MySQL (Default / Latest LTS)** from official MySQL CDN (`mysqld`)
  - **PostgreSQL** (`postgres` + `initdb`)
  - **MongoDB** (`mongod`)
  - **Redis** (`redis-server`), plus local **SQLite** files (`node:sqlite`)
  - Each managed local server runs as an actual background OS process bound to `127.0.0.1:<port>` with configurable username, password, database name, start/stop/restart controls, server logs, and a one-click copyable connection URL (`mysql://user:pass@127.0.0.1:3306/local_db`).
- **Docker &amp; External Auto-Discovery**: Automatically detects running Docker DB containers and local database servers on startup, plus direct connection via URL (`mysql://`, `postgres://`, `mongodb://`, `mssql://`, `redis://`).
- **Multi-Window Workbench Studio**: Open multiple query editors, table grids, schema designers, views/functions/procedures editors, SQL/CSV import wizard, and interactive ER diagrams side by side or detached into separate windows.
- **Custom Themes**: Curated dark/light themes plus full color, radius, density, and editor font size controls.
- **Built-in Updates**: Checks GitHub Releases on startup (toggleable) or anytime via **About &amp; Updates**.

## Download &amp; Install

Grab the installer for your OS from **[Latest Releases](https://github.com/nitishsingh10/DbWorkspace/releases/latest)**:

- **macOS (Apple Silicon &amp; Intel)**: `.dmg`
- **Windows (x64)**: `.exe` / `.msi`
- **Linux (x64)**: `.AppImage` / `.deb`

> **First launch note (unsigned open-source builds):**
> - **macOS**: After dragging `DbWorkspace.app` to Applications, if macOS says it is damaged/unverified, remove the browser download quarantine flag once in Terminal:
>   ```bash
>   xattr -cr /Applications/DbWorkspace.app
>   ```
> - **Windows**: Click **More info → Run anyway** in Microsoft Defender SmartScreen.

## Local Storage

Downloaded server runtimes, isolated database instances, connection profiles, and ER diagrams stay locally on your machine:

- **macOS**: `~/Library/Application Support/com.nitishsingh.dbworkspace/` (`runtimes/`, `instances/`)
- **Windows**: `%APPDATA%\com.nitishsingh.dbworkspace\` (`runtimes\`, `instances\`)
- **Linux**: `~/.local/share/com.nitishsingh.dbworkspace/` (`runtimes/`, `instances/`)

## Development

### Prerequisites
- **Node.js 24+**
- **pnpm 10+**
- **Rust toolchain** (for Tauri desktop bundles)

### Run Locally (Web + Engine Server)
```bash
pnpm install
pnpm dev
```
This launches the local Node engine &amp; process manager on `127.0.0.1:4310` and the UI on `http://localhost:1420/`.

### Build Standalone Desktop Installer
```bash
pnpm build:desktop
```

## Publishing a New Update (Maintainers)

1. Bump `"version"` consistently in `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`.
2. Tag and push to trigger GitHub Actions multi-OS builds &amp; `latest.json` updater generation:
   ```bash
   git tag v0.2.0
   git push origin main v0.2.0
   ```
