# Compressor

A local-first desktop video compression and resolution-auditing utility built with **Electron**, **React**, **TypeScript**, and bundled **FFmpeg / FFprobe** binaries.

Compressor encodes video queues offline with hardware acceleration (NVENC, Quick Sync, AMF) or multi-worker CPU segment encoding, and includes a recursive folder scanner to locate and safely downscale oversized high-resolution footage.

> **Windows Installer**: Download the packaged x64 installer (`Compressor Setup 1.0.0.exe`) from the [Releases](https://github.com/SMAbbasHussain/Video-Compressor/releases) page.

---

## Screenshots

### Batch Compression Workspace
![Compress workspace](docs/screenshots/compress-workspace.png)

### Folder Scanner & Resolution Downscaler
![Folder scan workspace](docs/screenshots/scan-folder.png)

---

## Key Features

### Batch Video Compression
- **Drag-and-drop & multi-file queue**: Drop files directly onto the empty stage or onto an active queue (`MP4`, `MKV`, `MOV`, `AVI`, `WebM`, `FLV`, `WMV`, `M4V`), inspect probed stream metadata (resolution, file size, duration, video codec, frame rate), and process batches with live per-file and overall ETA telemetry.
- **Codec options & Auto analysis**:
  - **AV1** (`libsvtav1` with `libaom-av1` fallback, MKV output)
  - **H.265 / HEVC** (`libx265` / hardware HEVC with `hvc1` tagging)
  - **H.264** (`libx264` / hardware H.264 High profile)
  - **Auto**: Probes source codec efficiency and bits-per-pixel to recommend per-file encoding settings, estimate size savings, and warn when a source is already efficiently compressed.
- **Hardware acceleration with automatic fallback**: Probes available GPU encoders (`*_nvenc`, `*_qsv`, `*_amf`) at runtime and falls back to software encoding when hardware encoding is unavailable or disabled.
- **Parallel segment encoding**: For software CPU encodes of videos `>= 30s`, splits the video track on keyframes into segments, encodes across a configurable worker pool, and remuxes cleanly with the audio track.
- **Container-safe audio handling**: Copy the original audio stream (automatically re-encoding if an MP4 container cannot store codecs like Opus, Vorbis, FLAC, or DTS), optimize to `96 kbps` (`libopus` in MKV, `aac` in MP4), or strip audio entirely.
- **Safe in-place replacement**: Encodes to a temporary file beside the source and replaces the original **only** when the compressed file is strictly smaller. If the encoded file is equal or larger, the temporary file is removed and the original stays untouched.

### Folder Scanner & Aspect-Aware Downscaling
- **Recursive library audit**: Scans a directory and its subfolders (skipping hidden directories and system folders like `node_modules` and `$RECYCLE.BIN`) to find every video whose short side exceeds a chosen target (`2160p`, `1440p`, `1080p`, `720p`, `480p`).
- **Short-side scaling without distortion**: Constrains the decoded frame's short side so landscape, portrait, ultrawide, 4:3, and rotation-metadata videos scale proportionally without ever upscaling.
- **Savings projection & selective control**: Estimates post-downscale size and space recovered per file and in aggregate, supports sorting by saving, size, or resolution, lets you exclude/restore individual files, and asks for inline confirmation before replacing files in-place.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Desktop Runtime | Electron 33 (`contextIsolation: true`, `nodeIntegration: false`) |
| Renderer UI | React 18, TypeScript 5.6, Tailwind CSS 3 |
| Bundler & Typography | Vite 6, local `@fontsource-variable/geist` & `@fontsource-variable/geist-mono` |
| Media Engine | Bundled `ffmpeg-static` and `@derhuerst/ffprobe-static` |
| Packaging | `electron-builder` (Windows NSIS installer + unpacked x64 build) |

---

## Project Structure

```text
Video-Compressor/
├── electron/
│   ├── main.ts                 # BrowserWindow lifecycle, IPC handlers, batch & folder scan orchestration
│   ├── preload.ts              # Context-isolated window.electronAPI bridge (incl. webUtils.getPathForFile)
│   ├── ffmpeg.ts               # FFprobe wrapper, GPU capability probe, Auto recommender, single & parallel FFmpeg runner
│   └── output.ts               # Output path resolution, temp path naming, and smaller-only atomic replacement
├── src/
│   ├── App.tsx                 # Top-level app shell, two-pane Compress workspace, batch telemetry & summary
│   ├── main.tsx                # React entrypoint + bundled Geist / Geist Mono fonts
│   ├── index.css               # Base studio tokens, precision range sliders, scrollbars, reduced-motion rules
│   ├── types.ts                # Shared TypeScript interfaces for settings, progress, scan, and ElectronAPI
│   ├── utils.ts                # Formatting, clamping, file-extension validation, and downscale size estimation
│   ├── services/
│   │   └── electronBridge.ts   # Runtime mode detection ('electron', 'preview', 'electron-preload-error', 'browser-unsupported')
│   └── components/
│       ├── ui/Primitives.tsx   # Reusable studio UI primitives (Card, Button, Badge, SegmentedControl, ToggleSwitch, ProgressBar, StatusBanner)
│       ├── DropZone.tsx        # Keyboard-accessible drag-and-drop / file-picker drop stage
│       ├── SettingsPanel.tsx   # Unified encoding inspector (codec, embedded quality, preset, resolution, audio, threads, GPU)
│       ├── QualitySlider.tsx   # 0–100 quality control with tier readouts
│       ├── ProgressCard.tsx    # Live per-file + batch progress monitor with FPS, speed, and ETA
│       └── ScanPanel.tsx       # Folder scan configuration, savings summary, responsive table/cards, and downscale workflow
├── output.test.mjs             # Unit tests for output path naming and safe replacement semantics
├── outputNames.test.js         # Unit tests for container/basename selection
├── ui-utils.test.mjs           # Unit tests for UI utilities and Electron/preview bridge runtime modes
├── _verify_downscale_scale.js  # Integration test verifying FFmpeg scale filters on real generated test videos
├── index.html
├── package.json
├── tailwind.config.js
├── tsconfig.json
├── tsconfig.electron.json
└── vite.config.ts
```

---

## Getting Started

### Prerequisites
- **Node.js** 20+ (tested on Node 22+)
- **npm** 10+

### Install Dependencies
```bash
npm install
```

### Run the Desktop App (Development)
Compiles the Electron main/preload TypeScript files, starts the Vite dev server, and launches Electron:
```bash
npm run electron:dev
```

### Run Browser UI Preview (No Electron Required)
Starts the Vite dev server with an interactive simulated preview bridge (`?preview=1` is also supported on preview builds; production browser access without Electron fails closed with a clear notice):
```bash
npm run dev
```

### Build & Package Windows Release
Compiles Electron TypeScript (`dist-electron/`), builds the Vite renderer bundle (`dist/`), and creates the Windows NSIS installer and unpacked desktop binary in `release/`:
```bash
npm run package
```

---

## Testing & Verification

### Unit & Bridge Tests
Runs all 22 automated tests covering safe file replacement, output naming, UI utilities, and Electron/preview bridge behavior:
```bash
node --test output.test.mjs outputNames.test.js ui-utils.test.mjs
```

### FFmpeg Aspect-Ratio Scaling Verification
Requires compiled Electron output (`npx tsc -p tsconfig.electron.json`). Generates real temporary test clips (landscape, portrait, ultrawide, 4:3, rotated metadata, and already-at-target) and verifies output dimensions via FFprobe:
```bash
npx tsc -p tsconfig.electron.json
node _verify_downscale_scale.js
```

### Type Checking & Production Build
```bash
npx tsc -p tsconfig.electron.json --noEmit
npm run build:vite
```

---

## Architecture Notes

- **Security boundary**: The renderer runs with `contextIsolation: true` and `nodeIntegration: false`. All filesystem access, dialogs, FFprobe calls, and FFmpeg processes execute exclusively in the Electron main process behind a typed `window.electronAPI` preload bridge.
- **Failure handling**: During batch compression, partial temporary outputs are always deleted on cancellation or error; failed source inputs are moved to a `failed/` subfolder alongside the input rather than silently overwritten.
- **Offline readiness**: FFmpeg, FFprobe, and the `Geist` / `Geist Mono` variable fonts are bundled locally, so the packaged application runs completely offline with zero external network dependencies.
