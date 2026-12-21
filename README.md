# YouTube Clip Maker

A lightweight Manifest V3 browser extension for **any Chromium-based browser** (Vivaldi, Chrome, Brave, Edge, Opera, Arc, Chromium) on **Windows, macOS, and Linux** — clip and download videos from **YouTube, YouTube Shorts, and 1,000+ other websites** (X/Twitter, Reddit, TikTok, Instagram, Twitch, Vimeo, Kick, Rumble, direct video links, and more) with fast `yt-dlp` + `FFmpeg` downloads.

## Install

### Windows
Double-click **[Install on Windows.cmd](Install%20on%20Windows.cmd)** — automatically sets up Python, `yt-dlp`, and `FFmpeg` if needed, registers the background helper for all Chromium browsers, copies the extension folder path, opens your active browser's Extensions page, and highlights the folder in Explorer for drag-and-drop.

### macOS
Double-click **[Install on Mac.command](Install%20on%20Mac.command)** — installs `yt-dlp` and `ffmpeg` (via Homebrew if present), registers the helper for all Chromium browsers, copies the folder path, highlights it in Finder, and opens your browser's Extensions page.

### Linux
Run in Terminal:
```bash
chmod +x install.sh && ./install.sh
```
Turn on **Developer mode** on your browser's Extensions page, click **Load unpacked**, and select/paste this folder.

*(If the background helper isn't installed, the extension automatically falls back to built-in WebCodecs browser recording.)*

## Features

- **Right-sidebar card on YouTube Watch**: Click the **`✂`** button in YouTube's player bar (or the extension toolbar icon). Automatically exits Theater mode when opened and restores Theater mode when closed.
- **Full YouTube Shorts support**: Click **`✂ Clip Short`** on any Short to open a draggable side card with an interactive scrub bar, active-reel sync, and true vertical resolution (`1080×1920`, etc.).
- **Works on ANY website (1,000+ sites)**: Click the extension icon in your toolbar — or **right-click any video/page/link → `Clip / Download video`** — on X/Twitter, Reddit, TikTok, Instagram, Twitch, Vimeo, news sites, or direct `.mp4` links. Auto-probes available resolutions/60fps via `yt-dlp`, lets you download the full video or trim a clip range on the page, and falls back to the `<video>` source URL or built-in browser recording automatically.
- **Native scrub-bar highlight**: Highlights your `[start → end]` clip directly on YouTube's progress bar.
- **Smart chapters**: Auto-detects chapters (including auto-generated chapters), auto-selects the current chapter when opened, and includes a live **`Use current chapter (...)`** button.
- **Fast, keyboard-friendly trimming**:
  - **`Start here [`** and **`End here ]`** buttons (plus `[` / `]` hotkeys and `Esc` to close).
  - **`↑` / `↓`** inside Start/End fields nudges by `±1s` (`Shift + ↑/↓` for `±5s`).
  - **`▶ Preview`** / **`⏹ Stop`** plays just your selected range and pauses at the end.
  - **`🔗`** copies the video title, timed `&t=` link, and full URL.
- **Simple by default, smart under Advanced**:
  - Defaults to **`1080p · 30 fps`** (or the highest available if a video caps lower) with live size estimate and a quiet note if over the 64 MB WhatsApp video limit (send as a file up to 2 GB).
  - Expand **`Advanced ▾`** to choose only the resolutions (`480p`–`4K`) and frame rates (`30 fps` / `60 fps`) actually available on the current video, plus **Compact / Standard / High** bitrate quality.
- **Fast downloads with live progress & Cancel**: Download just your clip (**Download MP4 clip**) or the entire video (**Full video**), cancel anytime without leaving orphan processes, and click **Show in folder** to highlight the saved `.mp4` in Explorer, Finder, or your Linux file manager.
