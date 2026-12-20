# YouTube Clip Maker (Browser Extension)

A cross-platform Manifest V3 browser extension for **any Chromium-based browser** (Vivaldi, Chrome, Brave, Edge, Opera, Arc, Chromium) on **Windows, macOS, and Linux** — adds a clean YouTube clip card right beside the video with fast `yt-dlp` + `FFmpeg` clipping.

## Install

### Windows
Double-click **[Install on Windows.cmd](Install%20on%20Windows.cmd)** — installs Python / `yt-dlp` / `FFmpeg` if needed, registers the fast helper for all Chromium browsers, copies the folder path, opens your active browser's Extensions page, and highlights the folder in Explorer for drag-and-drop.

### macOS
Double-click **[Install on Mac.command](Install%20on%20Mac.command)** — installs `yt-dlp` / `ffmpeg` (via Homebrew if present), registers the helper for all Chromium browsers, copies the folder path, highlights it in Finder, and opens your browser's Extensions page.

### Linux
Run in Terminal:
```bash
chmod +x install.sh && ./install.sh
```
Then turn on **Developer mode** on your browser's Extensions page, click **Load unpacked**, and paste/select this folder.

*(If the native helper isn't installed, the extension automatically falls back to built-in WebCodecs browser recording.)*

## Features

- **Right-sidebar YouTube card**: Click the `✂` button in YouTube's player (or the extension toolbar icon). Automatically exits Theater mode when opened and returns to Theater mode when closed.
- **Native YouTube scrub-bar highlight**: Shows your `[start → end]` range directly on YouTube's progress bar.
- **Chapter select**: Auto-detects YouTube chapters (including auto-generated chapters), auto-selects the current chapter on open, and includes a live **`Use current chapter (...)`** button.
- **Quick clipping**: **`Start here [`** and **`End here ]`** buttons (plus `[` / `]` hotkeys and **`▶ Preview`**).
- **Simple by default, powerful under Advanced**:
  - Defaults to **1080p · 30 fps** with live estimated file size and a quiet note if over the 64 MB WhatsApp video limit (send as a file up to 2 GB).
  - Expand **Advanced ▾** for **480p / 720p / 1080p / 1440p / 4K**, **30 fps / 60 fps**, and **Compact / Standard / High** bitrate quality.
- **Full video download & Show in folder**: Download either the selected clip (**Download MP4 clip**) or the entire video (**Full video**), then reveal it in Windows Explorer, macOS Finder, or your Linux file manager.
