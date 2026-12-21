/* Native YouTube Clip Sidebar Card: docked at top of #secondary with Theater Mode auto-toggle */
(function () {
  "use strict";

  if (window.__ytClipMakerOverlayLoaded) return;
  window.__ytClipMakerOverlayLoaded = true;

  const U = window.ClipUtils;
  const B = window.__ytClipMakerBridge;
  if (!U || !B) return;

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
    wasTheater: false,
    videoId: null,
    url: null,
    title: "",
    duration: 0,
    position: 0,
    ready: false,
    chapters: [],
    selectedChapterIdx: "",
    start: 0,
    end: 30,
    valid: false,
    quality: "1080p",
    fps: 30,
    bitrateMode: "standard",
    availableQualities: ["480p", "720p", "1080p"],
    has60fps: false,
    fps60Qualities: [],
    formatsLoadedFor: null,
    userChangedQuality: false,
    busy: false,
    lastFilePath: null,
    lastDownloadId: null,
  };

  let host = null;
  let shadow = null;
  let els = {};
  let rangeHighlight = null;

  const CARD_CSS = `
    :host {
      all: initial;
      display: block;
      position: relative;
      z-index: 20;
      width: 100%;
      margin: 0 0 18px;
      font-family: "Roboto", "Segoe UI", system-ui, sans-serif;
    }
    :host(.shorts-floating) {
      position: fixed;
      right: 22px;
      top: 80px;
      width: 340px;
      max-width: calc(100vw - 24px);
      max-height: calc(100vh - 104px);
      overflow-y: auto;
      margin: 0;
      z-index: 2147483640;
    }
    .card {
      --ink: #f3f7f5;
      --dim: #a8b9b0;
      --line: rgba(56, 193, 134, 0.36);
      --line-soft: rgba(255, 255, 255, 0.14);
      --surface: #141c19;
      --field: #202c27;
      --green: #38c186;
      --mint: rgba(56, 193, 134, 0.22);
      --on-green: #061a11;
      --warn: #ffd17a;
      --error: #ff9e96;
      position: relative;
      overflow: hidden;
      color: var(--ink);
      background: var(--surface);
      border: 1.5px solid var(--line);
      border-radius: 14px;
      box-shadow: 0 8px 26px rgba(0, 0, 0, 0.35);
      padding: 16px;
      font-size: 14px;
      line-height: 1.4;
      display: grid;
      gap: 14px;
      box-sizing: border-box;
    }
    .card[data-theme="light"] {
      --ink: #0f1f18;
      --dim: #4c6157;
      --line: rgba(20, 100, 74, 0.36);
      --line-soft: rgba(0, 0, 0, 0.14);
      --surface: #f4faf7;
      --field: #ffffff;
      --green: #14644a;
      --mint: #d6f0e4;
      --on-green: #ffffff;
      --warn: #8a5300;
      --error: #b3261e;
      box-shadow: 0 6px 20px rgba(14, 42, 30, 0.12);
    }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }

    .top-progress {
      position: absolute;
      top: 0;
      left: 0;
      height: 4px;
      width: 0%;
      background: var(--green);
      transition: width 140ms ease;
    }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--line-soft);
    }
    .title-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-weight: 700;
      font-size: 16px;
      color: var(--green);
    }

    .stack { display: grid; gap: 8px; }
    .row { display: flex; align-items: center; gap: 8px; }
    .row.between { justify-content: space-between; }

    button, input, select {
      font: inherit;
      color: inherit;
      min-width: 0;
    }
    button, input[type="text"], select {
      border: 1px solid var(--line-soft);
      border-radius: 9px;
      background: var(--field);
      padding: 9px 11px;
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
    button:hover:not(:disabled) {
      border-color: var(--green);
      background: var(--mint);
    }
    button:disabled { opacity: 0.45; cursor: default; }
    button[aria-pressed="true"] {
      border-color: var(--green);
      background: var(--mint);
      color: var(--green);
    }

    .chapter-row {
      display: grid;
      gap: 6px;
    }
    #chapter-select {
      width: 100%;
      text-overflow: ellipsis;
    }
    .chapter-current-btn {
      width: 100%;
      color: var(--green);
      border-color: var(--line);
      padding: 7px 10px;
      font-size: 13px;
    }

    .points {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .point {
      display: grid;
      gap: 6px;
    }
    .here-btn {
      width: 100%;
      color: var(--green);
      border-color: var(--line);
      padding: 8px 10px;
    }
    .here-btn kbd {
      font: inherit;
      font-size: 11px;
      opacity: 0.65;
    }
    .time-input {
      width: 100%;
      text-align: center;
      font-variant-numeric: tabular-nums;
      font-weight: 650;
      font-size: 15px;
      padding: 8px;
    }

    .quick-row {
      display: grid;
      grid-template-columns: repeat(3, 1fr) auto;
      gap: 6px;
    }
    .pill {
      padding: 7px 10px;
      font-size: 13px;
      color: var(--dim);
    }
    .pill:hover:not(:disabled) { color: var(--ink); }

    .summary-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 13px;
      color: var(--dim);
    }
    .adv-box {
      display: grid;
      gap: 10px;
      padding: 11px;
      border: 1px solid var(--line-soft);
      border-radius: 10px;
      background: rgba(0, 0, 0, 0.14);
    }
    .card[data-theme="light"] .adv-box {
      background: rgba(0, 0, 0, 0.03);
    }
    .adv-label {
      font-size: 11.5px;
      font-weight: 650;
      color: var(--dim);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .seg {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(70px, 1fr));
      gap: 6px;
    }
    .seg button {
      padding: 7px 8px;
      font-size: 13px;
    }
    .qualities {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .q-btn {
      flex: 1 1 30%;
      flex-direction: column;
      padding: 8px 6px;
      gap: 1px;
      font-size: 13.5px;
    }
    .q-btn small {
      font-size: 12px;
      opacity: 0.8;
      font-weight: 500;
    }

    .actions {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 8px;
    }
    button.primary {
      background: var(--green);
      color: var(--on-green);
      border-color: var(--green);
      padding: 11px 16px;
      font-size: 15px;
      font-weight: 700;
    }
    button.primary:hover:not(:disabled) {
      filter: brightness(1.07);
      background: var(--green);
      color: var(--on-green);
    }

    .close-btn {
      border: 0;
      background: transparent;
      color: var(--dim);
      padding: 5px 9px;
      font-size: 16px;
    }
    .close-btn:hover { color: var(--ink); background: var(--field); }

    .warn {
      font-size: 12.5px;
      color: var(--warn);
      font-weight: 500;
    }
    .status {
      font-size: 13px;
      color: var(--green);
      font-weight: 600;
    }
    .status.error { color: var(--error); }
    .link-btn {
      border: 0;
      background: transparent;
      color: var(--green);
      padding: 2px 4px;
      font-size: 13px;
      text-decoration: underline;
    }
    .link-btn:hover { background: transparent; filter: brightness(1.12); }
  `;

  function isShortsPage() {
    return /^\/shorts\//i.test(location.pathname);
  }

  function isTheaterMode() {
    if (isShortsPage()) return false;
    const flexy = document.querySelector("ytd-watch-flexy");
    return Boolean(flexy && flexy.hasAttribute("theater"));
  }

  function toggleTheaterMode() {
    if (isShortsPage()) return;
    const btn = document.querySelector(".ytp-size-button");
    if (btn) btn.click();
  }

  function getSidebarAnchor() {
    if (isShortsPage()) return document.body;
    return (
      document.querySelector("ytd-watch-flexy #secondary-inner") ||
      document.querySelector("ytd-watch-flexy #secondary") ||
      document.querySelector("#secondary-inner") ||
      document.querySelector("#secondary") ||
      document.querySelector("#below") ||
      document.body
    );
  }

  function ensureMountedInSidebar() {
    const anchor = getSidebarAnchor();
    if (!anchor) return false;

    if (!host) {
      host = document.createElement("div");
      host.id = "yt-clip-maker-sidebar-host";
      host.hidden = true;
      shadow = host.attachShadow({ mode: "open" });

      shadow.innerHTML = `
        <style>${CARD_CSS}</style>
        <div class="card" id="card">
          <div class="top-progress" id="progress-fill"></div>

          <div class="header">
            <span class="title-pill" id="clip-len">✂ Clip · 0:30</span>
            <div class="row">
              <button type="button" class="pill" id="preview-btn" title="Preview clip">▶ Preview</button>
              <button type="button" class="close-btn" id="close-btn" title="Close (Esc)">✕</button>
            </div>
          </div>

          <div class="chapter-row">
            <select id="chapter-select" aria-label="Select chapter">
              <option value="">No chapters</option>
            </select>
            <button type="button" class="chapter-current-btn" id="this-chapter" hidden>Use current chapter</button>
          </div>

          <div class="points">
            <div class="point">
              <button type="button" class="here-btn" id="from-here" title="Set start to current playback time (hotkey: [)">Start here <kbd>[</kbd></button>
              <input type="text" class="time-input" id="start-input" value="0:00" aria-label="Start time">
            </div>
            <div class="point">
              <button type="button" class="here-btn" id="to-here" title="Set end to current playback time (hotkey: ])">End here <kbd>]</kbd></button>
              <input type="text" class="time-input" id="end-input" value="0:30" aria-label="End time">
            </div>
          </div>

          <div class="summary-row">
            <span id="summary-text">1080p · 30 fps · —</span>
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
              <span class="adv-label">Bitrate quality</span>
              <div class="seg">
                <button type="button" id="br-compact" aria-pressed="false">Compact</button>
                <button type="button" id="br-standard" aria-pressed="true">Standard</button>
                <button type="button" id="br-high" aria-pressed="false">High</button>
              </div>
            </div>
          </div>

          <div class="warn" id="wa-warn" hidden></div>

          <div class="actions">
            <button type="button" class="primary" id="download-btn">Download MP4 clip</button>
            <button type="button" class="pill" id="full-btn" title="Download entire video at selected quality">Full video</button>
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
        progressFill: q("progress-fill"),
        clipLen: q("clip-len"),
        chapterSelect: q("chapter-select"),
        thisChapter: q("this-chapter"),
        fromHere: q("from-here"),
        toHere: q("to-here"),
        startInput: q("start-input"),
        endInput: q("end-input"),
        previewBtn: q("preview-btn"),
        closeBtn: q("close-btn"),
        summaryText: q("summary-text"),
        advToggle: q("adv-toggle"),
        advBox: q("adv-box"),
        fpsSection: q("fps-section"),
        fps30: q("fps-30"),
        fps60: q("fps-60"),
        waWarn: q("wa-warn"),
        foot: q("foot"),
        status: q("status"),
        revealBtn: q("reveal-btn"),
        fullBtn: q("full-btn"),
        downloadBtn: q("download-btn"),
      };
      for (const item of QUALITIES) {
        els[`q-${item.id}`] = q(`q-${item.id}`);
        els[`est-${item.id}`] = q(`est-${item.id}`);
      }
      for (const mode of BITRATE_MODES) {
        els[`br-${mode.id}`] = q(`br-${mode.id}`);
      }

      wireEvents();
      renderChapters();
    }

    const floating = isShortsPage() || anchor === document.body;
    host.classList.toggle("shorts-floating", floating);
    if (host.parentElement !== anchor) {
      if (floating) anchor.appendChild(host);
      else anchor.prepend(host);
    }
    return true;
  }

  function updateScrubBarHighlight() {
    if (isShortsPage()) {
      if (rangeHighlight) rangeHighlight.style.display = "none";
      return;
    }
    const bar = document.querySelector(".ytp-progress-bar");
    if (!bar || !state.open || !state.valid || !state.duration) {
      if (rangeHighlight) rangeHighlight.style.display = "none";
      return;
    }
    if (!rangeHighlight || rangeHighlight.parentElement !== bar) {
      if (rangeHighlight) rangeHighlight.remove();
      rangeHighlight = document.createElement("div");
      rangeHighlight.className = "yt-clip-maker-range";
      rangeHighlight.style.cssText =
        "position:absolute;top:-2px;bottom:-2px;pointer-events:none;z-index:45;" +
        "background:rgba(56,193,134,0.38);border-left:3px solid #38c186;border-right:3px solid #38c186;" +
        "border-radius:2px;box-sizing:border-box;";
      bar.appendChild(rangeHighlight);
    }
    const startPct = Math.max(0, Math.min(100, (state.start / state.duration) * 100));
    const endPct = Math.max(startPct, Math.min(100, (state.end / state.duration) * 100));
    rangeHighlight.style.display = "block";
    rangeHighlight.style.left = `${startPct}%`;
    rangeHighlight.style.width = `${Math.max(0.4, endPct - startPct)}%`;
  }

  function setStatus(msg, isError = false) {
    if (!els.status) return;
    els.status.textContent = msg || "";
    els.status.classList.toggle("error", Boolean(isError));
    els.foot.hidden = !msg && !state.lastFilePath && !state.lastDownloadId;
  }

  function findChapterIndexAt(time) {
    for (let i = 0; i < state.chapters.length; i++) {
      const ch = state.chapters[i];
      if (time >= ch.start_time - 0.1 && time < ch.end_time) return i;
    }
    return -1;
  }

  function selectChapterByIndex(idx, seek = true) {
    const ch = state.chapters[idx];
    if (!ch) return;
    state.selectedChapterIdx = String(idx);
    if (els.chapterSelect) els.chapterSelect.value = String(idx);
    setRange(ch.start_time, ch.end_time, seek);
  }

  function setRange(start, end, seek = false) {
    const dur = state.duration || Infinity;
    state.start = Math.max(0, Math.min(start, dur));
    state.end = Math.max(state.start, Math.min(end, dur));
    state.valid = state.end - state.start >= U.MIN_CLIP_DURATION;
    state.lastFilePath = null;
    state.lastDownloadId = null;
    if (els.startInput) els.startInput.value = U.stamp(state.start);
    if (els.endInput) els.endInput.value = U.stamp(state.end);
    setStatus("");
    if (seek) B.seek(state.start);
    render();
  }

  function validateInputs() {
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
    setStatus("");
    render();
  }

  function renderChapters() {
    if (!els.chapterSelect) return;
    els.chapterSelect.replaceChildren();
    if (!state.chapters.length) {
      const none = document.createElement("option");
      none.value = "";
      none.textContent = "No chapters in this video";
      els.chapterSelect.appendChild(none);
      els.chapterSelect.disabled = true;
      els.thisChapter.hidden = true;
      return;
    }

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = `Select chapter (${state.chapters.length})…`;
    els.chapterSelect.appendChild(placeholder);

    state.chapters.forEach((ch, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = `${U.stamp(ch.start_time)} · ${ch.title}`;
      els.chapterSelect.appendChild(opt);
    });

    els.chapterSelect.value = state.selectedChapterIdx;
    els.chapterSelect.disabled = state.busy;
    els.thisChapter.hidden = false;
  }

  function render() {
    updateScrubBarHighlight();
    if (!host || !state.open) return;

    els.card.dataset.theme = document.documentElement.hasAttribute("dark") ? "dark" : "light";
    if (els.chapterSelect && els.chapterSelect.parentElement) {
      els.chapterSelect.parentElement.hidden = isShortsPage();
    }

    const clipLen = state.valid ? Math.max(0, state.end - state.start) : 0;
    els.clipLen.textContent = clipLen ? `✂ Clip · ${U.stamp(clipLen)}` : "✂ Clip";

    els.startInput.disabled = !state.ready || state.busy;
    els.endInput.disabled = !state.ready || state.busy;
    els.fromHere.disabled = !state.ready || state.busy;
    els.toHere.disabled = !state.ready || state.busy;
    els.previewBtn.disabled = !state.ready || !state.valid || state.busy;
    els.chapterSelect.disabled = state.busy || !state.chapters.length;
    els.thisChapter.disabled = state.busy || !state.chapters.length;
    if (state.chapters.length) {
      const curIdx = findChapterIndexAt(state.position);
      const curCh = curIdx >= 0 ? state.chapters[curIdx] : null;
      els.thisChapter.textContent = curCh
        ? `Use current chapter (${curCh.title.length > 26 ? curCh.title.slice(0, 25) + "…" : curCh.title})`
        : "Use current chapter";
    }

    const brObj = BITRATE_MODES.find((m) => m.id === state.bitrateMode) || BITRATE_MODES[1];
    const availSet = new Set(state.availableQualities.length ? state.availableQualities : ["480p", "720p", "1080p"]);
    const can60AtSelected = state.has60fps && (!state.fps60Qualities.length || state.fps60Qualities.includes(state.quality));
    if (!can60AtSelected && state.fps !== 30) {
      state.fps = 30;
    }
    const fpsMult = state.fps >= 60 ? 1.35 : 1.0;

    let selectedBytes = 0;
    let selectedLabel = "1080p";
    for (const item of QUALITIES) {
      const btn = els[`q-${item.id}`];
      const available = availSet.has(item.id);
      btn.hidden = !available;
      const estBytes = clipLen * ((item.bitrate * fpsMult * brObj.scale) / 8);
      btn.setAttribute("aria-pressed", String(state.quality === item.id));
      btn.disabled = state.busy;
      els[`est-${item.id}`].textContent = clipLen ? `~${U.sizeLabel(estBytes)}` : "—";
      if (state.quality === item.id) {
        selectedBytes = estBytes;
        selectedLabel = item.label;
      }
    }

    els.fpsSection.hidden = !can60AtSelected;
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
    const brSuffix = state.bitrateMode === "standard" ? "" : ` · ${brObj.label}`;
    els.summaryText.textContent = `${selectedLabel} · ${state.fps} fps${brSuffix}${clipLen ? ` · ~${U.sizeLabel(selectedBytes)}` : ""}`;

    if (clipLen > 0 && selectedBytes > WHATSAPP_FILE_LIMIT) {
      els.waWarn.hidden = false;
      els.waWarn.textContent = "⚠ Over 2 GB WhatsApp file limit";
    } else if (clipLen > 0 && selectedBytes > WHATSAPP_VIDEO_LIMIT) {
      els.waWarn.hidden = false;
      els.waWarn.textContent = "⚠ Over 64 MB — send as a file in WhatsApp (up to 2 GB)";
    } else {
      els.waWarn.hidden = true;
    }

    els.downloadBtn.disabled = !state.ready || !state.valid || state.busy;
    els.fullBtn.disabled = !state.ready || state.busy;
    if (!state.busy) els.downloadBtn.textContent = "Download MP4 clip";
    els.revealBtn.hidden = !(state.lastFilePath || state.lastDownloadId);
    els.foot.hidden = !els.status.textContent && els.revealBtn.hidden;
  }

  function markStartHere() {
    if (!state.ready || state.busy) return;
    const s = Math.round(state.position * 100) / 100;
    const e = state.end <= s + 0.5 ? Math.min(state.duration || s + 30, s + 30) : state.end;
    state.selectedChapterIdx = "";
    if (els.chapterSelect) els.chapterSelect.value = "";
    setRange(s, e, false);
  }

  function markEndHere() {
    if (!state.ready || state.busy) return;
    const e = Math.round(state.position * 100) / 100;
    const s = state.start >= e - 0.5 ? Math.max(0, e - 30) : state.start;
    state.selectedChapterIdx = "";
    if (els.chapterSelect) els.chapterSelect.value = "";
    setRange(s, e, false);
  }

  function wireEvents() {
    els.closeBtn.addEventListener("click", () => toggle(false));
    els.fromHere.addEventListener("click", markStartHere);
    els.toHere.addEventListener("click", markEndHere);
    els.previewBtn.addEventListener("click", () => {
      if (state.valid) B.playSelection(state.start, state.end);
    });

    els.chapterSelect.addEventListener("change", () => {
      const idx = els.chapterSelect.value;
      if (idx === "") return;
      selectChapterByIndex(Number(idx), true);
    });

    els.thisChapter.addEventListener("click", () => {
      const idx = findChapterIndexAt(state.position);
      if (idx >= 0) selectChapterByIndex(idx, false);
    });

    for (const input of [els.startInput, els.endInput]) {
      input.addEventListener("change", validateInputs);
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") input.blur();
      });
      input.addEventListener("keyup", (e) => e.stopPropagation());
    }

    els.advToggle.addEventListener("click", () => {
      state.advancedOpen = !state.advancedOpen;
      render();
    });

    for (const item of QUALITIES) {
      els[`q-${item.id}`].addEventListener("click", () => {
        state.quality = item.id;
        state.userChangedQuality = true;
        render();
      });
    }

    els.fps30.addEventListener("click", () => { state.fps = 30; render(); });
    els.fps60.addEventListener("click", () => { state.fps = 60; render(); });

    for (const mode of BITRATE_MODES) {
      els[`br-${mode.id}`].addEventListener("click", () => {
        state.bitrateMode = mode.id;
        render();
      });
    }

    els.fullBtn.addEventListener("click", async () => {
      if (state.busy || !state.url) return;
      state.busy = true;
      state.lastFilePath = null;
      state.lastDownloadId = null;
      els.progressFill.style.width = "12%";
      els.downloadBtn.textContent = "Downloading full…";
      setStatus("");
      render();

      try {
        const res = await chrome.runtime.sendMessage({
          type: "FAST_CLIP",
          fullVideo: true,
          url: state.url,
          title: state.title,
          quality: state.quality,
          fps: state.fps,
        });
        if (!res || !res.ok) {
          throw new Error((res && res.error) || "Full video download failed.");
        }
        els.progressFill.style.width = "100%";
        state.lastFilePath = res.path || null;
        setStatus(`Saved full (${U.sizeLabel(res.bytes)})`);
      } catch (err) {
        setStatus(err && err.message ? err.message : String(err), true);
      } finally {
        state.busy = false;
        setTimeout(() => {
          if (!state.busy && els.progressFill) els.progressFill.style.width = "0%";
        }, 1200);
        render();
      }
    });

    els.downloadBtn.addEventListener("click", async () => {
      if (state.busy || !state.valid) return;
      state.busy = true;
      state.lastFilePath = null;
      state.lastDownloadId = null;
      els.progressFill.style.width = "12%";
      els.downloadBtn.textContent = "Downloading…";
      setStatus("");
      render();

      try {
        const brObj = BITRATE_MODES.find((m) => m.id === state.bitrateMode) || BITRATE_MODES[1];
        const fastRes = await chrome.runtime.sendMessage({
          type: "FAST_CLIP",
          url: state.url,
          title: state.title,
          start: state.start,
          end: state.end,
          quality: state.quality,
          fps: state.fps,
          bitrateScale: brObj.scale,
        });

        if (fastRes && fastRes.ok) {
          els.progressFill.style.width = "100%";
          state.lastFilePath = fastRes.path || null;
          setStatus(`Saved (${U.sizeLabel(fastRes.bytes)})`);
          return;
        }

        if (fastRes && fastRes.nativeUnavailable) {
          els.downloadBtn.textContent = "Recording…";
          const res = await B.recordSelection({
            title: state.title,
            start: state.start,
            end: state.end,
            preset: state.quality === "1080p" ? "gameplay" : "standard",
            limit: WHATSAPP_FILE_LIMIT,
            fit: false,
            onProgress: ({ percent }) => {
              els.progressFill.style.width = `${Math.max(0, Math.min(100, percent || 0))}%`;
              els.downloadBtn.textContent = `Recording… ${percent || 0}%`;
            },
          });
          setStatus(`Saved (${U.sizeLabel(res.bytes)})`);
          return;
        }

        throw new Error((fastRes && fastRes.error) || "Download failed.");
      } catch (err) {
        setStatus(err && err.message ? err.message : String(err), true);
      } finally {
        state.busy = false;
        setTimeout(() => {
          if (!state.busy && els.progressFill) els.progressFill.style.width = "0%";
        }, 1200);
        render();
      }
    });

    els.revealBtn.addEventListener("click", () => {
      if (state.lastFilePath) {
        chrome.runtime.sendMessage({ type: "REVEAL_PATH", path: state.lastFilePath }).catch(() => {});
      } else if (state.lastDownloadId) {
        chrome.runtime.sendMessage({ type: "SHOW_IN_FOLDER", downloadId: state.lastDownloadId }).catch(() => {});
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    if (!state.open || state.busy) return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)) {
      return;
    }
    if (e.key === "[") {
      e.preventDefault();
      e.stopPropagation();
      markStartHere();
    } else if (e.key === "]") {
      e.preventDefault();
      e.stopPropagation();
      markEndHere();
    } else if (e.key === "Escape") {
      toggle(false);
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === "FAST_CLIP_PROGRESS" && state.busy && els.progressFill) {
      els.progressFill.style.width = `${Math.max(8, Math.min(96, msg.percent || 0))}%`;
      els.downloadBtn.textContent = msg.stage || "Working…";
    } else if (msg.type === "DOWNLOAD_TRACKED" && msg.downloadId) {
      state.lastDownloadId = msg.downloadId;
      render();
    }
  });

  let shortsFab = null;

  function ensureShortsButton() {
    const onShorts = isShortsPage() && Boolean(U.canonicalYouTubeUrl(location.href));
    if (!onShorts) {
      if (shortsFab) shortsFab.style.display = "none";
      return;
    }
    if (!shortsFab || !document.body.contains(shortsFab)) {
      shortsFab = document.createElement("button");
      shortsFab.type = "button";
      shortsFab.id = "yt-clip-maker-shorts-fab";
      shortsFab.title = "Clip YouTube Short";
      shortsFab.setAttribute("aria-label", "Clip YouTube Short");
      shortsFab.style.cssText =
        "position:fixed;right:22px;bottom:24px;z-index:2147483635;" +
        "display:inline-flex;align-items:center;gap:7px;padding:10px 15px;" +
        "border-radius:999px;border:1.5px solid rgba(56,193,134,0.6);" +
        "background:rgba(20,28,25,0.94);color:#38c186;font:600 13.5px/1 'Roboto','Segoe UI',sans-serif;" +
        "cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,0.42);backdrop-filter:blur(10px);";
      shortsFab.innerHTML =
        `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg><span>Clip Short</span>`;
      shortsFab.addEventListener("click", (e) => {
        e.stopPropagation();
        toggle();
      });
      document.body.appendChild(shortsFab);
    }
    shortsFab.style.display = state.open ? "none" : "inline-flex";
  }

  function ensurePlayerButton() {
    ensureShortsButton();
    if (isShortsPage()) return;
    const parsed = U.canonicalYouTubeUrl(location.href);
    if (!parsed) return;
    const rightControls = document.querySelector(".ytp-right-controls");
    if (!rightControls || rightControls.querySelector(".yt-clip-maker-btn")) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ytp-button yt-clip-maker-btn";
    btn.title = "Clip YouTube video";
    btn.setAttribute("aria-label", "Clip YouTube video");
    btn.style.cssText = "display:inline-flex;align-items:center;justify-content:center;vertical-align:top;";
    btn.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block;margin:auto"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>`;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggle();
    });
    rightControls.prepend(btn);
  }

  async function refreshFormats() {
    const vid = state.videoId;
    if (!vid) return;
    const info = await B.getAvailableFormats();
    if (state.videoId !== vid) return;
    if (info && Array.isArray(info.qualities) && info.qualities.length) {
      state.availableQualities = info.qualities;
      state.has60fps = Boolean(info.has60fps);
      state.fps60Qualities = Array.isArray(info.fps60Qualities) ? info.fps60Qualities : [];
      state.formatsLoadedFor = vid;

      // Default to 1080p / 30fps unless unavailable on this video or user already picked one
      if (!state.userChangedQuality || !state.availableQualities.includes(state.quality)) {
        if (state.availableQualities.includes("1080p")) {
          state.quality = "1080p";
        } else {
          state.quality = state.availableQualities[state.availableQualities.length - 1];
        }
      }
      if (!state.has60fps || (state.fps60Qualities.length && !state.fps60Qualities.includes(state.quality))) {
        state.fps = 30;
      }
      render();
    }
  }

  async function refreshChapters(autoSelectCurrent = false) {
    if (!state.videoId) return;
    const chapters = await B.getChapters(state.videoId, state.duration);
    if (state.videoId && chapters && chapters.length) {
      state.chapters = chapters;
      if (autoSelectCurrent) {
        const idx = findChapterIndexAt(state.position);
        if (idx >= 0) {
          selectChapterByIndex(idx, false);
        }
      }
      renderChapters();
      render();
    }
  }

  async function syncFromYouTube() {
    ensurePlayerButton();
    const cur = B.getCurrentState();
    if (!cur.onYouTube) {
      if (state.open) toggle(false);
      return;
    }

    if (state.open) ensureMountedInSidebar();

    const videoChanged = cur.videoId !== state.videoId;
    state.url = cur.url;
    state.title = cur.title;
    state.duration = cur.duration;
    state.position = cur.currentTime;
    state.ready = cur.ready;

    if (videoChanged) {
      state.videoId = cur.videoId;
      state.chapters = [];
      state.selectedChapterIdx = "";
      state.availableQualities = ["480p", "720p", "1080p"];
      state.has60fps = false;
      state.fps60Qualities = [];
      state.formatsLoadedFor = null;
      state.quality = "1080p";
      state.fps = 30;
      state.userChangedQuality = false;
      const defaultEnd = cur.duration > 0
        ? (isShortsPage() ? Math.round(cur.duration * 100) / 100 : Math.min(30, Math.round(cur.duration * 100) / 100))
        : 30;
      setRange(0, defaultEnd, false);
      renderChapters();
      refreshFormats();
      if (!isShortsPage()) refreshChapters(false);
    } else if (cur.duration > 0 && state.end > cur.duration + 0.5) {
      setRange(0, isShortsPage() ? Math.round(cur.duration * 100) / 100 : Math.min(30, Math.round(cur.duration * 100) / 100), false);
    }

    if (state.open) render();
  }

  function toggle(forceOpen) {
    const nextOpen = typeof forceOpen === "boolean" ? forceOpen : !state.open;

    if (nextOpen) {
      // If currently in Theater mode, exit it so the right sidebar appears beside the video
      if (isTheaterMode()) {
        state.wasTheater = true;
        toggleTheaterMode();
      } else {
        state.wasTheater = false;
      }

      if (!ensureMountedInSidebar()) return;
      state.open = true;
      host.hidden = false;

      const cur = B.getCurrentState();
      if (cur.videoId) state.videoId = cur.videoId;
      renderChapters();
      if (state.chapters.length) {
        const idx = findChapterIndexAt(cur.currentTime);
        if (idx >= 0) {
          selectChapterByIndex(idx, false);
        }
      } else if (cur.ready && state.start === 0 && cur.currentTime > 2 && cur.currentTime < cur.duration - 1) {
        const s = Math.floor(cur.currentTime);
        setRange(s, Math.min(cur.duration, s + 30), false);
      }
      if (cur.videoId && state.formatsLoadedFor !== cur.videoId) {
        refreshFormats();
      }
      if (cur.videoId && !state.chapters.length && !isShortsPage()) {
        refreshChapters(true);
      }
      ensureShortsButton();
      syncFromYouTube();
      render();
    } else {
      state.open = false;
      if (host) host.hidden = true;
      updateScrubBarHighlight();
      ensureShortsButton();

      // Restore Theater mode if it was active before opening Clip mode
      if (state.wasTheater) {
        state.wasTheater = false;
        if (!isTheaterMode()) {
          toggleTheaterMode();
        }
      }
    }
  }

  window.__ytClipMakerOverlay = { toggle };

  document.addEventListener("yt-navigate-finish", () => syncFromYouTube());
  setInterval(syncFromYouTube, 250);
  syncFromYouTube();
})();
