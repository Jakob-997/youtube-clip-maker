/* Universal in-page Clip & Download overlay for ANY website (X, Reddit, TikTok, Twitch, Vimeo, direct videos, etc.) */
(function () {
  "use strict";

  if (window.__ytClipMakerUniversalLoaded) return;
  window.__ytClipMakerUniversalLoaded = true;

  const U = window.ClipUtils;
  if (!U) return;

  const WHATSAPP_VIDEO_LIMIT = 64_000_000;
  const WHATSAPP_FILE_LIMIT = 2_000_000_000;
  const QUALITIES = [
    { id: "480p", label: "480p", bitrate: 900_000 },
    { id: "720p", label: "720p", bitrate: 1_600_000 },
    { id: "1080p", label: "1080p", bitrate: 3_200_000 },
    { id: "1440p", label: "1440p", bitrate: 6_000_000 },
    { id: "4k", label: "4K", bitrate: 12_000_000 },
  ];
  const BITRATE_MODES = [
    { id: "compact", label: "Compact", scale: 0.7 },
    { id: "standard", label: "Standard", scale: 1.0 },
    { id: "high", label: "High", scale: 1.5 },
  ];

  const state = {
    open: false,
    advancedOpen: false,
    url: location.href,
    fallbackVideoUrl: "",
    title: document.title || "Video",
    siteName: location.hostname.replace(/^www\./, ""),
    duration: 0,
    position: 0,
    hasVideoElement: false,
    previewing: false,
    start: 0,
    end: 30,
    valid: false,
    quality: "1080p",
    fps: 30,
    bitrateMode: "standard",
    availableQualities: ["480p", "720p", "1080p"],
    has60fps: false,
    fps60Qualities: [],
    probing: false,
    probeNote: "",
    busy: false,
    busyCancelled: false,
    lastFilePath: null,
    lastDownloadId: null,
    draggingHandle: null,
  };

  let host = null;
  let shadow = null;
  let els = {};
  let activeVideo = null;
  let selectionEnd = null;
  let activeAbort = null;
  let pollTimer = null;

  const CSS = `
    :host {
      all: initial;
      position: fixed;
      right: 22px;
      top: 22px;
      width: 360px;
      max-width: calc(100vw - 24px);
      max-height: calc(100vh - 44px);
      overflow-y: auto;
      z-index: 2147483645;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .card {
      --ink: #f3f7f5;
      --dim: #a3b6ac;
      --line: rgba(56, 193, 134, 0.4);
      --line-soft: rgba(255, 255, 255, 0.14);
      --surface: rgba(18, 26, 23, 0.97);
      --field: #202d28;
      --green: #38c186;
      --mint: rgba(56, 193, 134, 0.22);
      --on-green: #051910;
      --warn-bg: rgba(255, 209, 122, 0.12);
      --warn: #ffd17a;
      --warn-line: rgba(255, 209, 122, 0.32);
      --error: #ff9e96;
      --danger-bg: rgba(255, 110, 100, 0.16);
      --danger-line: rgba(255, 130, 120, 0.42);
      position: relative;
      overflow: hidden;
      color: var(--ink);
      background: var(--surface);
      border: 1.5px solid var(--line);
      border-radius: 14px;
      box-shadow: 0 16px 46px rgba(0, 0, 0, 0.52);
      backdrop-filter: blur(16px);
      padding: 15px;
      font-size: 13.5px;
      line-height: 1.4;
      display: grid;
      gap: 12px;
      box-sizing: border-box;
      animation: ucm-in 150ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    @media (prefers-color-scheme: light) {
      .card {
        --ink: #0f1f18;
        --dim: #4c6157;
        --line: rgba(20, 100, 74, 0.36);
        --line-soft: rgba(0, 0, 0, 0.13);
        --surface: rgba(246, 251, 248, 0.98);
        --field: #ffffff;
        --green: #14644a;
        --mint: #d6f0e4;
        --on-green: #ffffff;
        --warn-bg: #fff6e0;
        --warn: #8a5300;
        --warn-line: #f0ca78;
        --error: #b3261e;
        --danger-bg: #fdeceb;
        --danger-line: #e5a39e;
        box-shadow: 0 14px 38px rgba(14, 42, 30, 0.22);
      }
    }
    @keyframes ucm-in {
      from { opacity: 0; transform: translateY(-6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }

    .top-progress {
      position: absolute;
      top: 0;
      left: 0;
      height: 3.5px;
      width: 0%;
      background: linear-gradient(90deg, var(--green), #7ef0bc, var(--green));
      background-size: 200% 100%;
      transition: width 160ms ease;
    }
    .top-progress.active { animation: ucm-shimmer 1.4s linear infinite; }
    @keyframes ucm-shimmer {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--line-soft);
      cursor: grab;
      user-select: none;
    }
    .header:active { cursor: grabbing; }
    .title-wrap { min-width: 0; flex: 1; }
    .title-pill {
      font-weight: 700;
      font-size: 15px;
      color: var(--green);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .subtitle {
      font-size: 11.5px;
      color: var(--dim);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .stack { display: grid; gap: 7px; }
    .row { display: flex; align-items: center; gap: 6px; }
    .row.between { justify-content: space-between; }

    button, input {
      font: inherit;
      color: inherit;
      min-width: 0;
    }
    button, input[type="text"] {
      border: 1px solid var(--line-soft);
      border-radius: 9px;
      background: var(--field);
      padding: 8px 10px;
      transition: border-color 120ms ease, background-color 120ms ease;
    }
    button:focus-visible, input:focus-visible {
      outline: 2px solid var(--green);
      outline-offset: 1px;
    }
    button {
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      white-space: nowrap;
    }
    button:hover:not(:disabled) { border-color: var(--green); background: var(--mint); }
    button:disabled { opacity: 0.42; cursor: default; }
    button[aria-pressed="true"] {
      border-color: var(--green);
      background: var(--mint);
      color: var(--green);
    }

    .url-row {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 6px;
    }
    .url-input {
      width: 100%;
      font-size: 12.5px;
      padding: 7px 9px;
    }

    .timeline {
      position: relative;
      height: 24px;
      display: flex;
      align-items: center;
      user-select: none;
      touch-action: none;
      cursor: pointer;
    }
    .bar {
      position: relative;
      width: 100%;
      height: 9px;
      border-radius: 5px;
      background: var(--field);
      border: 1px solid var(--line-soft);
      overflow: hidden;
    }
    .sel {
      position: absolute;
      top: 0;
      bottom: 0;
      background: var(--mint);
      border-inline: 2px solid var(--green);
    }
    .playhead {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: var(--ink);
      pointer-events: none;
    }
    .handle {
      position: absolute;
      top: 50%;
      width: 13px;
      height: 19px;
      border-radius: 4px;
      background: var(--green);
      border: 2px solid var(--surface);
      transform: translate(-50%, -50%);
      cursor: ew-resize;
    }

    .points {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 9px;
    }
    .point { display: grid; gap: 5px; }
    .here-btn {
      width: 100%;
      color: var(--green);
      border-color: var(--line);
      padding: 7px 9px;
      font-size: 13px;
    }
    .here-btn kbd { font: inherit; font-size: 11px; opacity: 0.65; }
    .time-input {
      width: 100%;
      text-align: center;
      font-variant-numeric: tabular-nums;
      font-weight: 650;
      font-size: 14.5px;
      padding: 7px;
    }

    .pill {
      padding: 6px 9px;
      font-size: 12.5px;
      color: var(--dim);
    }
    .pill:hover:not(:disabled) { color: var(--ink); }

    .summary-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
      color: var(--dim);
      font-variant-numeric: tabular-nums;
    }
    .adv-box {
      display: grid;
      gap: 10px;
      padding: 10px;
      border: 1px solid var(--line-soft);
      border-radius: 10px;
      background: rgba(0, 0, 0, 0.14);
    }
    @media (prefers-color-scheme: light) {
      .adv-box { background: rgba(0, 0, 0, 0.03); }
    }
    .adv-label {
      font-size: 11px;
      font-weight: 700;
      color: var(--dim);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .seg {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(70px, 1fr));
      gap: 6px;
    }
    .seg button { padding: 6px 8px; font-size: 12.5px; }
    .qualities { display: flex; flex-wrap: wrap; gap: 6px; }
    .q-btn {
      flex: 1 1 30%;
      flex-direction: column;
      padding: 7px 6px;
      gap: 1px;
      font-size: 13px;
    }
    .q-btn small { font-size: 11px; opacity: 0.8; font-weight: 500; }

    .actions {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 8px;
    }
    button.primary {
      background: var(--green);
      color: var(--on-green);
      border-color: var(--green);
      padding: 10px 14px;
      font-size: 14px;
      font-weight: 700;
    }
    button.primary:hover:not(:disabled) {
      filter: brightness(1.07);
      background: var(--green);
      color: var(--on-green);
    }
    button.cancel-btn {
      color: var(--error);
      border-color: var(--danger-line);
      background: var(--danger-bg);
      padding: 10px 12px;
      font-size: 13px;
    }

    .close-btn {
      border: 0;
      background: transparent;
      color: var(--dim);
      padding: 4px 8px;
      font-size: 15px;
    }
    .close-btn:hover { color: var(--ink); background: var(--field); }

    .warn {
      font-size: 12px;
      color: var(--warn);
      background: var(--warn-bg);
      border: 1px solid var(--warn-line);
      border-radius: 8px;
      padding: 6px 9px;
    }
    .status { font-size: 12.5px; color: var(--green); font-weight: 600; overflow-wrap: anywhere; }
    .status.error { color: var(--error); }
    .link-btn {
      border: 0;
      background: transparent;
      color: var(--green);
      padding: 2px 4px;
      font-size: 12.5px;
      text-decoration: underline;
      flex-shrink: 0;
    }
    .link-btn:hover { background: transparent; }
  `;

  function findBestPageVideo() {
    const videos = Array.from(document.querySelectorAll("video")).filter((v) => {
      const rect = v.getBoundingClientRect();
      return (v.readyState >= 1 || v.currentSrc || v.src) && rect.width >= 80 && rect.height >= 80;
    });
    if (!videos.length) return null;
    videos.sort((a, b) => {
      // Prefer currently playing video, then largest visible area
      const aPlay = !a.paused ? 1 : 0;
      const bPlay = !b.paused ? 1 : 0;
      if (aPlay !== bPlay) return bPlay - aPlay;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    return videos[0];
  }

  function directHttpSrc(video) {
    if (!video) return "";
    const src = video.currentSrc || video.src || "";
    return /^https?:\/\//i.test(src) ? src : "";
  }

  function build() {
    if (host) return;
    host = document.createElement("div");
    host.id = "yt-clip-maker-universal-host";
    host.hidden = true;
    shadow = host.attachShadow({ mode: "open" });

    shadow.innerHTML = `
      <style>${CSS}</style>
      <div class="card" id="card">
        <div class="top-progress" id="progress-fill"></div>

        <div class="header" id="header" title="Drag to move">
          <div class="title-wrap">
            <div class="title-pill" id="heading">✂ Video Downloader</div>
            <div class="subtitle" id="subtitle"></div>
          </div>
          <div class="row">
            <button type="button" class="pill" id="preview-btn" hidden>▶ Preview</button>
            <button type="button" class="close-btn" id="close-btn" title="Close (Esc)">✕</button>
          </div>
        </div>

        <div class="url-row">
          <input type="text" class="url-input" id="url-input" aria-label="Video URL" placeholder="Page or video URL">
          <button type="button" class="pill" id="probe-btn" title="Check video info & qualities">Check</button>
        </div>

        <div class="stack" id="clip-section" hidden>
          <div class="timeline" id="timeline">
            <div class="bar">
              <div class="sel" id="sel"></div>
              <div class="playhead" id="playhead"></div>
            </div>
            <div class="handle" id="handle-start" title="Drag start"></div>
            <div class="handle" id="handle-end" title="Drag end"></div>
          </div>

          <div class="points">
            <div class="point">
              <button type="button" class="here-btn" id="from-here">Start here <kbd>[</kbd></button>
              <input type="text" class="time-input" id="start-input" value="0:00" aria-label="Start time">
            </div>
            <div class="point">
              <button type="button" class="here-btn" id="to-here">End here <kbd>]</kbd></button>
              <input type="text" class="time-input" id="end-input" value="0:30" aria-label="End time">
            </div>
          </div>
        </div>

        <div class="summary-row">
          <span id="summary-text">1080p · 30 fps</span>
          <button type="button" class="pill" id="adv-toggle" aria-expanded="false">Advanced ▾</button>
        </div>

        <div class="adv-box" id="adv-box" hidden>
          <div class="stack">
            <span class="adv-label">Resolution</span>
            <div class="qualities">
              <button type="button" class="q-btn" id="q-480p" aria-pressed="false">480p<small id="est-480p">—</small></button>
              <button type="button" class="q-btn" id="q-720p" aria-pressed="false">720p<small id="est-720p">—</small></button>
              <button type="button" class="q-btn" id="q-1080p" aria-pressed="true">1080p<small id="est-1080p">—</small></button>
              <button type="button" class="q-btn" id="q-1440p" aria-pressed="false">1440p<small id="est-1440p">—</small></button>
              <button type="button" class="q-btn" id="q-4k" aria-pressed="false">4K<small id="est-4k">—</small></button>
            </div>
          </div>

          <div class="stack" id="fps-section" hidden>
            <span class="adv-label">Frame rate</span>
            <div class="seg">
              <button type="button" id="fps-30" aria-pressed="true">30 fps</button>
              <button type="button" id="fps-60" aria-pressed="false">60 fps</button>
            </div>
          </div>

          <div class="stack">
            <span class="adv-label">Bitrate quality (for clips)</span>
            <div class="seg">
              <button type="button" id="br-compact" aria-pressed="false">Compact</button>
              <button type="button" id="br-standard" aria-pressed="true">Standard</button>
              <button type="button" id="br-high" aria-pressed="false">High</button>
            </div>
          </div>
        </div>

        <div class="warn" id="wa-warn" hidden></div>

        <div class="actions">
          <button type="button" class="primary" id="full-btn">Download MP4</button>
          <button type="button" class="pill" id="clip-btn" hidden>Download clip</button>
          <button type="button" class="cancel-btn" id="cancel-btn" hidden>Cancel</button>
        </div>

        <div class="row between" id="foot" hidden>
          <span class="status" id="status"></span>
          <button type="button" class="link-btn" id="reveal-btn" hidden>Show in folder</button>
        </div>
      </div>
    `;

    const q = (id) => shadow.getElementById(id);
    els = {
      card: q("card"),
      header: q("header"),
      progressFill: q("progress-fill"),
      heading: q("heading"),
      subtitle: q("subtitle"),
      previewBtn: q("preview-btn"),
      closeBtn: q("close-btn"),
      urlInput: q("url-input"),
      probeBtn: q("probe-btn"),
      clipSection: q("clip-section"),
      timeline: q("timeline"),
      sel: q("sel"),
      playhead: q("playhead"),
      handleStart: q("handle-start"),
      handleEnd: q("handle-end"),
      fromHere: q("from-here"),
      toHere: q("to-here"),
      startInput: q("start-input"),
      endInput: q("end-input"),
      summaryText: q("summary-text"),
      advToggle: q("adv-toggle"),
      advBox: q("adv-box"),
      fpsSection: q("fps-section"),
      fps30: q("fps-30"),
      fps60: q("fps-60"),
      waWarn: q("wa-warn"),
      fullBtn: q("full-btn"),
      clipBtn: q("clip-btn"),
      cancelBtn: q("cancel-btn"),
      foot: q("foot"),
      status: q("status"),
      revealBtn: q("reveal-btn"),
    };
    for (const item of QUALITIES) {
      els[`q-${item.id}`] = q(`q-${item.id}`);
      els[`est-${item.id}`] = q(`est-${item.id}`);
    }
    for (const mode of BITRATE_MODES) {
      els[`br-${mode.id}`] = q(`br-${mode.id}`);
    }

    wireEvents();
    document.body.appendChild(host);
  }

  function setStatus(msg, isError = false) {
    if (!els.status) return;
    els.status.textContent = msg || "";
    els.status.classList.toggle("error", Boolean(isError));
    els.foot.hidden = !msg && !state.lastFilePath && !state.lastDownloadId;
  }

  function setRange(start, end, seek = false) {
    const dur = state.duration || Infinity;
    state.start = Math.max(0, Math.min(start, dur));
    state.end = Math.max(state.start, Math.min(end, dur));
    state.valid = state.end - state.start >= U.MIN_CLIP_DURATION;
    if (els.startInput && shadow.activeElement !== els.startInput) els.startInput.value = U.stamp(state.start);
    if (els.endInput && shadow.activeElement !== els.endInput) els.endInput.value = U.stamp(state.end);
    if (seek && activeVideo) activeVideo.currentTime = state.start;
    render();
  }

  function validateInputs(which) {
    const s = U.parseTime(els.startInput.value);
    const e = U.parseTime(els.endInput.value);
    const max = state.duration || Infinity;
    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e < s || e > max + 0.002 || e - s < U.MIN_CLIP_DURATION) {
      state.valid = false;
      setStatus("Check start and end times.", true);
      render();
      return;
    }
    state.start = s;
    state.end = e;
    state.valid = true;
    els.startInput.value = U.stamp(s);
    els.endInput.value = U.stamp(e);
    setStatus("");
    if (activeVideo && which === "start") activeVideo.currentTime = s;
    else if (activeVideo && which === "end") activeVideo.currentTime = e;
    render();
  }

  async function probeUrl(targetUrl) {
    const url = (targetUrl || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) return;
    state.probing = true;
    state.probeNote = "Checking video info…";
    render();

    try {
      const res = await chrome.runtime.sendMessage({ type: "FAST_PROBE", url });
      if (res && res.ok) {
        if (res.title) state.title = res.title;
        if (res.duration > 0) {
          state.duration = res.duration;
          if (!state.valid || state.end > res.duration + 0.5) {
            setRange(0, Math.round(res.duration * 100) / 100, false);
          }
        }
        if (Array.isArray(res.qualities) && res.qualities.length) {
          state.availableQualities = res.qualities;
          state.has60fps = Boolean(res.has60fps);
          state.fps60Qualities = Array.isArray(res.fps60Qualities) ? res.fps60Qualities : [];
          if (!state.availableQualities.includes(state.quality)) {
            state.quality = state.availableQualities.includes("1080p")
              ? "1080p"
              : state.availableQualities[state.availableQualities.length - 1];
          }
        }
        state.probeNote = res.extractor ? `${res.extractor} video detected` : "Video ready";
      } else {
        state.probeNote = state.hasVideoElement
          ? "Using on-page video player"
          : "Paste a video link or click Download MP4";
      }
    } catch {
      state.probeNote = state.hasVideoElement ? "Using on-page video player" : "";
    } finally {
      state.probing = false;
      render();
    }
  }

  function render() {
    if (!host || !state.open) return;

    const clipLen = state.valid ? Math.max(0, state.end - state.start) : 0;
    const isPartialClip = state.duration > 0 && state.valid && (state.start > 0.2 || state.end < state.duration - 0.2);

    els.heading.textContent = isPartialClip ? `✂ Clip · ${U.stamp(clipLen)}` : "✂ Video Downloader";
    els.subtitle.textContent = state.probeNote || state.title || state.siteName;

    const showClip = state.duration > 0;
    els.clipSection.hidden = !showClip;
    els.previewBtn.hidden = !state.hasVideoElement || !showClip;
    els.previewBtn.textContent = state.previewing ? "⏹ Stop" : "▶ Preview";
    els.previewBtn.disabled = state.busy || !state.valid;
    els.fromHere.disabled = !state.hasVideoElement || state.busy;
    els.toHere.disabled = !state.hasVideoElement || state.busy;
    els.startInput.disabled = state.busy;
    els.endInput.disabled = state.busy;
    els.urlInput.disabled = state.busy;
    els.probeBtn.disabled = state.busy || state.probing;

    if (showClip && state.duration > 0) {
      const startPct = Math.max(0, Math.min(100, (state.start / state.duration) * 100));
      const endPct = Math.max(startPct, Math.min(100, (state.end / state.duration) * 100));
      const playPct = Math.max(0, Math.min(100, (state.position / state.duration) * 100));
      els.sel.style.left = `${startPct}%`;
      els.sel.style.width = `${Math.max(0.8, endPct - startPct)}%`;
      els.handleStart.style.left = `${startPct}%`;
      els.handleEnd.style.left = `${endPct}%`;
      els.playhead.style.left = `${playPct}%`;
    }

    const brObj = BITRATE_MODES.find((m) => m.id === state.bitrateMode) || BITRATE_MODES[1];
    const availSet = new Set(state.availableQualities.length ? state.availableQualities : ["480p", "720p", "1080p"]);
    const can60 = state.has60fps && (!state.fps60Qualities.length || state.fps60Qualities.includes(state.quality));
    if (!can60 && state.fps !== 30) state.fps = 30;
    const fpsMult = state.fps >= 60 ? 1.35 : 1.0;

    let selectedBytes = 0;
    let selectedLabel = "1080p";
    const estDur = isPartialClip ? clipLen : state.duration;
    for (const item of QUALITIES) {
      const btn = els[`q-${item.id}`];
      btn.hidden = !availSet.has(item.id);
      const estBytes = estDur * ((item.bitrate * fpsMult * brObj.scale) / 8);
      btn.setAttribute("aria-pressed", String(state.quality === item.id));
      btn.disabled = state.busy;
      els[`est-${item.id}`].textContent = estDur ? `~${U.sizeLabel(estBytes)}` : "—";
      if (state.quality === item.id) {
        selectedBytes = estBytes;
        selectedLabel = item.label;
      }
    }

    els.fpsSection.hidden = !can60;
    els.fps30.setAttribute("aria-pressed", String(state.fps === 30));
    els.fps60.setAttribute("aria-pressed", String(state.fps === 60));
    els.fps30.disabled = els.fps60.disabled = state.busy;

    for (const mode of BITRATE_MODES) {
      els[`br-${mode.id}`].setAttribute("aria-pressed", String(state.bitrateMode === mode.id));
      els[`br-${mode.id}`].disabled = state.busy;
    }

    els.advBox.hidden = !state.advancedOpen;
    els.advToggle.setAttribute("aria-expanded", String(state.advancedOpen));
    els.advToggle.textContent = state.advancedOpen ? "Advanced ▴" : "Advanced ▾";
    els.summaryText.textContent = `${selectedLabel} · ${state.fps} fps${estDur ? ` · ~${U.sizeLabel(selectedBytes)}` : ""}`;

    if (estDur > 0 && selectedBytes > WHATSAPP_FILE_LIMIT) {
      els.waWarn.hidden = false;
      els.waWarn.textContent = "⚠ Over 2 GB WhatsApp file limit";
    } else if (estDur > 0 && selectedBytes > WHATSAPP_VIDEO_LIMIT) {
      els.waWarn.hidden = false;
      els.waWarn.textContent = "⚠ Over 64 MB — send as a file in WhatsApp (up to 2 GB)";
    } else {
      els.waWarn.hidden = true;
    }

    els.progressFill.classList.toggle("active", state.busy);
    els.fullBtn.disabled = state.busy || !els.urlInput.value.trim();
    els.clipBtn.hidden = state.busy || !showClip || !state.valid;
    els.clipBtn.disabled = state.busy || !state.valid;
    els.cancelBtn.hidden = !state.busy;

    if (!state.busy) {
      els.fullBtn.textContent = isPartialClip ? "Download MP4 clip" : "Download MP4";
      els.clipBtn.textContent = isPartialClip ? "Full video" : "Clip range";
    }
    els.revealBtn.hidden = !(state.lastFilePath || state.lastDownloadId);
    els.foot.hidden = !els.status.textContent && els.revealBtn.hidden;
  }

  async function runDownload(clipMode) {
    const targetUrl = els.urlInput.value.trim();
    if (state.busy || !targetUrl) return;
    state.busy = true;
    state.busyCancelled = false;
    state.lastFilePath = null;
    state.lastDownloadId = null;
    els.progressFill.style.width = "10%";
    els.fullBtn.textContent = clipMode ? "Downloading clip…" : "Downloading…";
    setStatus("");
    render();

    try {
      const brObj = BITRATE_MODES.find((m) => m.id === state.bitrateMode) || BITRATE_MODES[1];
      const msg = {
        type: "FAST_CLIP",
        fullVideo: !clipMode,
        url: targetUrl,
        fallbackUrl: state.fallbackVideoUrl,
        title: state.title || state.siteName,
        quality: state.quality,
        fps: state.fps,
        bitrateScale: brObj.scale,
      };
      if (clipMode) {
        msg.start = state.start;
        msg.end = state.end;
      }

      const res = await chrome.runtime.sendMessage(msg);
      if (state.busyCancelled) {
        setStatus("Download cancelled.");
        return;
      }
      if (res && res.ok) {
        els.progressFill.style.width = "100%";
        state.lastFilePath = res.path || null;
        setStatus(`Saved ${res.name} (${U.sizeLabel(res.bytes)})`);
        return;
      }

      // Fallback: if native helper isn't installed or site isn't supported by yt-dlp, record the on-page <video>
      if (activeVideo && window.ClipEncoder && state.duration > 0) {
        activeAbort = new AbortController();
        els.fullBtn.textContent = "Recording…";
        const recStart = clipMode ? state.start : 0;
        const recEnd = clipMode ? state.end : state.duration;
        const filename = U.sanitizeFilename(state.title || state.siteName);
        const rec = await window.ClipEncoder.encodeClip({
          video: activeVideo,
          start: recStart,
          end: recEnd,
          preset: state.quality === "1080p" ? "gameplay" : "standard",
          limit: WHATSAPP_FILE_LIMIT,
          fit: false,
          signal: activeAbort.signal,
          onProgress: ({ percent }) => {
            els.progressFill.style.width = `${Math.max(5, Math.min(99, percent || 0))}%`;
            els.fullBtn.textContent = `Recording… ${percent || 0}%`;
          },
        });
        await chrome.runtime.sendMessage({ type: "EXPECT_CLIP_DOWNLOAD", filename }).catch(() => {});
        const blobUrl = URL.createObjectURL(rec.blob);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = filename;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(blobUrl); }, 30_000);
        setStatus(`Saved ${filename} (${U.sizeLabel(rec.bytes)})`);
        return;
      }

      throw new Error((res && res.error) || "Could not download video from this page.");
    } catch (err) {
      if (state.busyCancelled) setStatus("Download cancelled.");
      else setStatus(err && err.message ? err.message : String(err), true);
    } finally {
      state.busy = false;
      state.busyCancelled = false;
      activeAbort = null;
      setTimeout(() => {
        if (!state.busy && els.progressFill) els.progressFill.style.width = "0%";
      }, 1200);
      render();
    }
  }

  function wireEvents() {
    els.closeBtn.addEventListener("click", () => toggle(false));

    // Draggable header
    let dragOffset = null;
    els.header.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      const rect = host.getBoundingClientRect();
      dragOffset = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      els.header.setPointerCapture(e.pointerId);
    });
    els.header.addEventListener("pointermove", (e) => {
      if (!dragOffset) return;
      const x = Math.max(8, Math.min(window.innerWidth - host.offsetWidth - 8, e.clientX - dragOffset.x));
      const y = Math.max(8, Math.min(window.innerHeight - 60, e.clientY - dragOffset.y));
      host.style.left = `${x}px`;
      host.style.top = `${y}px`;
      host.style.right = "auto";
    });
    els.header.addEventListener("pointerup", () => { dragOffset = null; });

    els.probeBtn.addEventListener("click", () => probeUrl(els.urlInput.value));
    els.urlInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") probeUrl(els.urlInput.value);
    });
    els.urlInput.addEventListener("keyup", (e) => e.stopPropagation());

    els.previewBtn.addEventListener("click", () => {
      if (!activeVideo || !state.valid) return;
      if (state.previewing) {
        selectionEnd = null;
        activeVideo.pause();
        state.previewing = false;
      } else {
        activeVideo.currentTime = state.start;
        selectionEnd = state.end;
        activeVideo.play().catch(() => {});
        state.previewing = true;
      }
      render();
    });

    const markStart = () => {
      if (!activeVideo || state.busy) return;
      const s = Math.round(activeVideo.currentTime * 100) / 100;
      const e = state.end <= s + 0.5 ? Math.min(state.duration || s + 30, s + 30) : state.end;
      setRange(s, e, false);
    };
    const markEnd = () => {
      if (!activeVideo || state.busy) return;
      const e = Math.round(activeVideo.currentTime * 100) / 100;
      const s = state.start >= e - 0.5 ? Math.max(0, e - 30) : state.start;
      setRange(s, e, false);
    };
    els.fromHere.addEventListener("click", markStart);
    els.toHere.addEventListener("click", markEnd);

    const timeAt = (clientX) => {
      const rect = els.timeline.getBoundingClientRect();
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * (state.duration || 0);
    };
    els.handleStart.addEventListener("pointerdown", (e) => {
      if (state.busy || !state.duration) return;
      e.stopPropagation();
      state.draggingHandle = "start";
      els.timeline.setPointerCapture(e.pointerId);
    });
    els.handleEnd.addEventListener("pointerdown", (e) => {
      if (state.busy || !state.duration) return;
      e.stopPropagation();
      state.draggingHandle = "end";
      els.timeline.setPointerCapture(e.pointerId);
    });
    els.timeline.addEventListener("pointerdown", (e) => {
      if (state.busy || !state.duration) return;
      state.draggingHandle = "playhead";
      els.timeline.setPointerCapture(e.pointerId);
      if (activeVideo) activeVideo.currentTime = timeAt(e.clientX);
    });
    els.timeline.addEventListener("pointermove", (e) => {
      if (!state.draggingHandle || !state.duration) return;
      const t = Math.round(timeAt(e.clientX) * 100) / 100;
      if (state.draggingHandle === "start") {
        setRange(Math.min(t, Math.max(0, state.end - 0.5)), state.end, true);
      } else if (state.draggingHandle === "end") {
        setRange(state.start, Math.max(t, Math.min(state.duration, state.start + 0.5)), false);
      } else if (activeVideo) {
        activeVideo.currentTime = t;
      }
    });
    els.timeline.addEventListener("pointerup", () => { state.draggingHandle = null; });

    for (const [which, input] of [["start", els.startInput], ["end", els.endInput]]) {
      input.addEventListener("change", () => validateInputs(which));
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") { validateInputs(which); input.blur(); }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const step = (e.shiftKey ? 5 : 1) * (e.key === "ArrowUp" ? 1 : -1);
          const cur = U.parseTime(input.value);
          if (!Number.isFinite(cur)) return;
          input.value = U.stamp(Math.max(0, Math.min(state.duration || Infinity, Math.round((cur + step) * 100) / 100)));
          validateInputs(which);
        }
      });
      input.addEventListener("keyup", (e) => e.stopPropagation());
    }

    els.advToggle.addEventListener("click", () => { state.advancedOpen = !state.advancedOpen; render(); });
    for (const item of QUALITIES) {
      els[`q-${item.id}`].addEventListener("click", () => { state.quality = item.id; render(); });
    }
    els.fps30.addEventListener("click", () => { state.fps = 30; render(); });
    els.fps60.addEventListener("click", () => { state.fps = 60; render(); });
    for (const mode of BITRATE_MODES) {
      els[`br-${mode.id}`].addEventListener("click", () => { state.bitrateMode = mode.id; render(); });
    }

    els.fullBtn.addEventListener("click", () => {
      const isPartial = state.duration > 0 && state.valid && (state.start > 0.2 || state.end < state.duration - 0.2);
      runDownload(isPartial);
    });
    els.clipBtn.addEventListener("click", () => {
      const isPartial = state.duration > 0 && state.valid && (state.start > 0.2 || state.end < state.duration - 0.2);
      runDownload(!isPartial);
    });

    els.cancelBtn.addEventListener("click", () => {
      if (!state.busy) return;
      state.busyCancelled = true;
      els.fullBtn.textContent = "Cancelling…";
      chrome.runtime.sendMessage({ type: "FAST_CLIP_CANCEL" }).catch(() => {});
      if (activeAbort) activeAbort.abort();
    });

    els.revealBtn.addEventListener("click", () => {
      if (state.lastFilePath) {
        chrome.runtime.sendMessage({ type: "REVEAL_PATH", path: state.lastFilePath }).catch(() => {});
      } else if (state.lastDownloadId) {
        chrome.runtime.sendMessage({ type: "SHOW_IN_FOLDER", downloadId: state.lastDownloadId }).catch(() => {});
      }
    });

    document.addEventListener("keydown", (e) => {
      if (!state.open || state.busy) return;
      const active = shadow && shadow.activeElement;
      if (active && active.tagName === "INPUT") return;
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target && e.target.isContentEditable)) return;
      if (e.key === "[") { e.preventDefault(); markStart(); }
      else if (e.key === "]") { e.preventDefault(); markEnd(); }
      else if (e.key === "Escape") { toggle(false); }
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === "TOGGLE_UNIVERSAL_OVERLAY") {
      toggle(undefined, msg.url);
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === "FAST_CLIP_PROGRESS" && state.busy && !state.busyCancelled && els.progressFill) {
      els.progressFill.style.width = `${Math.max(8, Math.min(98, msg.percent || 0))}%`;
      els.fullBtn.textContent = msg.stage || "Working…";
    } else if (msg.type === "DOWNLOAD_TRACKED" && msg.downloadId) {
      state.lastDownloadId = msg.downloadId;
      render();
    }
  });

  function syncPageVideo() {
    if (!state.open) return;
    const vid = findBestPageVideo();
    activeVideo = vid;
    state.hasVideoElement = Boolean(vid);
    if (vid) {
      state.fallbackVideoUrl = directHttpSrc(vid);
      if (Number.isFinite(vid.duration) && vid.duration > 0) {
        if (Math.abs(vid.duration - state.duration) > 0.5) {
          state.duration = vid.duration;
          setRange(0, Math.round(vid.duration * 100) / 100, false);
        }
      }
      state.position = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
      if (selectionEnd !== null && !vid.paused && vid.currentTime >= selectionEnd) {
        vid.pause();
        vid.currentTime = selectionEnd;
        selectionEnd = null;
      }
      state.previewing = selectionEnd !== null && !vid.paused;
    }
    render();
  }

  function toggle(forceOpen, overrideUrl) {
    build();
    const nextOpen = typeof forceOpen === "boolean" ? forceOpen : !state.open;
    state.open = nextOpen;
    host.hidden = !nextOpen;

    if (nextOpen) {
      state.url = overrideUrl || location.href;
      state.title = document.title || location.hostname;
      state.siteName = location.hostname.replace(/^www\./, "");
      els.urlInput.value = state.url;

      const vid = findBestPageVideo();
      activeVideo = vid;
      state.hasVideoElement = Boolean(vid);
      state.fallbackVideoUrl = directHttpSrc(vid);
      if (vid && Number.isFinite(vid.duration) && vid.duration > 0) {
        state.duration = vid.duration;
        setRange(0, Math.round(vid.duration * 100) / 100, false);
      } else {
        state.duration = 0;
        state.valid = false;
      }

      if (!pollTimer) pollTimer = setInterval(syncPageVideo, 200);
      render();
      probeUrl(state.url);
    } else {
      selectionEnd = null;
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }
  }

  window.__ytClipMakerUniversal = { toggle };
})();
