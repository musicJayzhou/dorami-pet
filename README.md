# Dorami Pet

Interactive Windows x64 desktop pet built with **Tauri 2 + Rust + vanilla TypeScript + Vite** (no frontend framework). A cat sits on your desktop, reacts to keyboard and mouse activity in real time, plays synthesized switch/click audio, and runs completely offline.

- Bundle ID: `dev.zhenp.dorami`
- Product Name: `Dorami Pet`
- Executable: `dorami-pet.exe`

## Prerequisites

- Rust (`cargo` / `rustc`, `x86_64-pc-windows-msvc` target)
- MSVC Build Tools (Desktop development with C++ / Windows SDK)
- Node.js + npm

## Development

```powershell
npm install
npm run dev          # Frontend Vite dev server (http://127.0.0.1:1420)
npm run tauri dev    # Full Tauri desktop dev mode
```

## Build

```powershell
npm run build        # TypeScript check + Vite bundle -> dist/
npm run tauri build  # Build release binary + NSIS installer
```

Rust-only check/build/test:

```powershell
cd src-tauri
cargo fetch
cargo test
cargo build --release
```

## Directory Layout

```text
dorami-pet/
├─ index.html                # Pet window entry (transparent, always-on-top, 564x480)
├─ settings.html             # Settings window entry
├─ src/                      # Pet window frontend (Canvas 2D renderer & state machine)
│  ├─ main.ts
│  ├─ style.css
│  └─ pet/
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
│  ├─ icons/                 # Application icons
│  └─ src/
│     ├─ main.rs             # Binary entry point
│     ├─ lib.rs              # App assembly, plugins, setup, command registration
│     ├─ config.rs           # StoredSettings atomic R/W & optional settings import
│     ├─ diag.rs             # diag.log (<unix_ms> <msg>) with size rotation
│     ├─ fullscreen.rs       # Fullscreen detection & running app list
│     ├─ input/              # Global read-only Win32 low-level input hooks
│     ├─ ipc.rs              # Tauri commands & event constants
│     └─ tray.rs             # System tray menu, pet visibility, position reset
├─ tools/
│  └─ synth_audio.py         # Deterministic procedural WAV sound effect generator
├─ vite.config.ts
├─ tsconfig.json
└─ package.json
```

## Configuration & Diagnostics

- Settings file: `%APPDATA%\dev.zhenp.dorami\settings.json` (atomic write via `.settings-*.tmp` → rename)
- Optional settings import: on first launch, if `settings.json` does not exist yet and `DORAMI_LEGACY_SETTINGS_PATH` is set, that file is imported read-only without modifying the source file.
- Diagnostic log: `%APPDATA%\dev.zhenp.dorami\diag.log` (`<unix_ms> <msg>`, rotated at 1 MiB).
