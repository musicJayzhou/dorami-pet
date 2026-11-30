# Clack Clack Rewrite (M0 Skeleton)

Clean-room Windows x64 rewrite of Clack Clack using **Tauri 2 + Rust + vanilla TypeScript + Vite** (no frontend framework, no copied assets).

- Bundle ID: `dev.zhenp.clackrewrite` (coexists with original `dev.mossling.companion`)
- Product Name: `Clack Clack`
- Executable: `clack-clack-rewrite.exe`

## Prerequisites

- Rust (`cargo` / `rustc`, `x86_64-pc-windows-msvc` target)
- MSVC Build Tools (Desktop development with C++ / Windows SDK)
- Node.js + npm

If `cargo` or `node` are not on your default `PATH`, prepend them in PowerShell:

```powershell
$env:PATH = "C:\Users\ZhenP\.cargo\bin;D:\Workspace\Pet\.tools\node-v26.13.1-win-x64;" + $env:PATH
```

## Development

```powershell
cd D:\Workspace\Pet\clack-clack-rewrite
npm install
npm run dev          # Frontend Vite dev server (http://127.0.0.1:1420)
npm run tauri dev    # Full Tauri desktop dev mode
```

## Build

```powershell
cd D:\Workspace\Pet\clack-clack-rewrite
npm run build        # TypeScript check + Vite bundle -> dist/
npm run tauri build  # Build release binary + NSIS installer
```

Rust-only check/build/test:

```powershell
cd D:\Workspace\Pet\clack-clack-rewrite\src-tauri
cargo fetch
cargo test
cargo build
```

## Directory Layout

```text
clack-clack-rewrite/
├─ index.html                # Pet window entry (transparent, always-on-top, 360x260)
├─ settings.html             # Settings window entry
├─ src/                      # Pet window frontend (Canvas 2D placeholder in M0)
│  ├─ main.ts
│  ├─ style.css
│  └─ pet/placeholder.ts
├─ settings/                 # Standalone settings window entry
│  ├─ main.ts
│  └─ style.css
├─ shared/                   # Shared TS types, Tauri IPC wrapper, settings panel UI
│  ├─ types.ts
│  ├─ ipc.ts
│  └─ settings-panel.ts
├─ src-tauri/
│  ├─ Cargo.toml             # Rust crate & Tauri plugin dependencies
│  ├─ tauri.conf.json        # Window/bundle/CSP configuration
│  ├─ capabilities/default.json
│  ├─ icons/                 # Clean-room generated icons
│  └─ src/
│     ├─ main.rs             # Binary entry point
│     ├─ lib.rs              # App assembly, plugins, setup, command registration
│     ├─ config.rs           # StoredSettings atomic R/W + legacy settings.json read-only import
│     ├─ diag.rs             # diag.log (<unix_ms> <msg>)
│     ├─ fullscreen.rs       # Fullscreen detection & app list (M5 skeleton)
│     ├─ input/win.rs        # Global low-level hook lifecycle (M1 skeleton)
│     ├─ ipc.rs              # 16 Tauri commands & 4 event constants
│     └─ tray.rs             # System tray menu, pet visibility, position reset
├─ vite.config.ts
├─ tsconfig.json
└─ package.json
```

## Configuration & Diagnostics

- Settings file: `%APPDATA%\dev.zhenp.clackrewrite\settings.json` (atomic write via `.settings-*.tmp` → rename)
- Legacy read-only import: on first launch, if our `settings.json` does not exist yet, `%APPDATA%\dev.mossling.companion\settings.json` (or `CLACK_LEGACY_SETTINGS_PATH`) is read without modifying it.
- Diagnostic log: `%APPDATA%\dev.zhenp.clackrewrite\diag.log` (`<unix_ms> <msg>`).
