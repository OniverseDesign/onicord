# Development & Packaging Guide

## Prerequisites

- **Node.js**: v20.0.0 or higher (v22 LTS recommended)
- **npm**: v8 or higher

## Getting Started

1. **Clone the repository:**
   ```bash
   git clone https://github.com/OniverseDesign/onicord.git
   cd onicord
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```
   *(This runs `postinstall` to configure `better-sqlite3` for Electron.)*

3. **Start the development environment:**
   ```bash
   npm run start
   ```
   Launches the Vite development server and the native Electron application concurrently.

## Useful Development Scripts

```bash
# Run automated unit tests (75 tests across 17 suites via node:test)
npm test

# Build frontend production bundle (Vite)
npm run build

# Build interactive web demo bundle (docs/demo/)
npm run build:demo

# Verify localization parity across English, Spanish, and Portuguese (2,368 keys)
npm run check:i18n

# Scan UI components for untokenized or hardcoded color classes
npm run audit:tokens

# Ensure platform-specific yt-dlp binary is present for local dev
npm run ensure-ytdlp
```

## Packaging & Releases

Compile standalone installers and binaries with `electron-builder`:

```bash
# Windows (NSIS installer & standalone portable executable)
npm run pack
npm run pack:portable

# Linux (Universal AppImage & Debian .deb package)
npm run pack:linux

# macOS (DMG installer & zipped bundle)
npm run pack:mac

# All platforms
npm run pack:all

# Export and synchronize release state to GitHub
npm run export:github
```

Compiled binaries are output to `release/` with maximum compression (`xz` on `.deb`) and post-pack hardening via `scripts/after-pack.cjs` (`@electron/fuses` with ASAR integrity validation, foreign prebuild pruning, and native addon checks). Automated multi-platform builds, a pre-build `validate` gate (`npm test` + `npm run check:i18n`), `SHA256SUMS.txt` generation, and WinGet manifest updates (`Onicord-Setup-*.exe`) run via GitHub Actions (`.github/workflows/release.yml`) whenever a `v*` tag is pushed.

## Technology Stack

- **Desktop Runtime**: Electron 33 (CommonJS Main, Preload, Utility Processes & Worker Threads) with `@electron/fuses` hardening
- **User Interface**: React 18, Vite 5, Tailwind CSS 3.4 (adaptive Light/Dark semantic tokens), Zustand 5, `@tanstack/react-virtual`, bundled `@fontsource-variable/roboto` & `roboto-mono`
- **Database & Storage**: `better-sqlite3` (WAL mode) + SHA-256 Content-Addressed Storage (CAS)
- **P2P Networking & Voice**: Hyperswarm (DHT & NAT hole punching, Noise XX), `simple-peer` (WebRTC mesh), and DeepFilterNet3 (WASM AudioWorklet neural noise suppression)
- **Media & Documents**: On-demand SHA-256 verified `yt-dlp` & `ffmpeg` (`binManagerService.cjs`), `torrent-stream`, `hls.js`, `pdfjs-dist`
- **Security**: Node.js `crypto` (Ed25519 identity & signing, X25519 ECDH, HKDF-SHA256, HMAC-SHA256, AES-256-GCM)
- **Internationalization**: `i18next` / `react-i18next` + main-process `i18nMain.cjs` (English, Spanish, Portuguese)
- **Testing**: Built-in Node.js test runner (`node --test tests/*.test.cjs`)

---

[Back to README](../../README.md)
