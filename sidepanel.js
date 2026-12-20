/* Side panel / full-tab UI controller for YouTube Clip Maker */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const U = window.ClipUtils;
  const video = $("video");

  const state = {
    mode: "youtube", // "youtube" | "local"
    theme: "light",
    activeTabId: null,
    youtube: null, // { videoId, url, title, duration, currentTime, paused, ready, adPlaying, chapters }
    local: null,   // { file, name, bytes, duration, objectUrl }
    start: 0,
    end: 0,
    position: 0,
    valid: false,
    preset: "standard",
    fit: false,
    exportTooLarge: false,
    busy: false,
    draggingSeek: false,
    localPlayingSelection: false,
    lastDownloadId: null,
    localAbort: null,
    lastVideoId: null,
  };

  const isFullTab = new URLSearchParams(location.search).get("full") === "1";
  if (isFullTab) $("open-tab").hidden = true;

  // --- Theme ---
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.dataset.theme = theme;
    $("theme-toggle").textContent = theme === "dark" ? "Light mode" : "Dark mode";
    paintTrack();
  }

  async function initTheme() {
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    let theme = prefersDark ? "dark" : "light";
    try {
      const stored = await chrome.storage.local.get("theme");
      if (stored && (stored.theme === "dark" || stored.theme === "light")) {
        theme = stored.theme;
      }
    } catch {}
    applyTheme(theme);
  }

  $("theme-toggle").addEventListener("click", () => {
    const next = state.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    chrome.storage.local.set({ theme: next }).catch(() => {});
  });

  $("open-tab").addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "OPEN_FULL_TAB" }).catch(() => {});
  });

  // --- Helpers ---
  function setStatus(id, message, isError = false) {
    const el = $(id);
    el.textContent = message || "";
    el.classList.toggle("error", Boolean(isError));
  }

  const limitValue = () => Number($("limit").value);
  const usingLocal = () => Boolean(state.local);
  const totalDuration = () => (state.local ? state.local.duration : state.youtube ? state.youtube.duration : 0);
  const hasSource = () => Boolean(state.local || state.youtube);

  function clearExportState() {
    state.fit = false;
    state.exportTooLarge = false;
    state.lastDownloadId = null;
    setStatus("export-status", "");
  }

  function setRange(start, end, seekPlayer = false) {
    state.start = start;
    state.end = end;
    state.valid = true;
    state.localPlayingSelection = false;
    $("start").value = U.stamp(start);
    $("end").value = U.stamp(end);
    setStatus("range-error", "");
    setStatus("copy-status", "");
    $("copy-fallback").hidden = true;
    clearExportState();
    if (seekPlayer) {
      seekTo(start);
    }
    render();
  }

  function validateRangeFromInputs() {
    const start = U.parseTime($("start").value);
    const end = U.parseTime($("end").value);
    const max = totalDuration() || Infinity;
    const valid =
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      start >= 0 &&
      end >= start &&
      end <= max + 0.001 &&
      end - start >= U.MIN_CLIP_DURATION;

    if (!valid) {
      state.valid = false;
      setStatus("range-error", "Enter a valid start and end time within the video.", true);
      render();
      return;
    }
    state.start = start;
    state.end = end;
    state.valid = true;
    setStatus("range-error", "");
    clearExportState();
    render();
  }

  function paintTrack() {
    const canvas = $("track");
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(10, Math.round(rect.width * dpr));
    const h = Math.max(10, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    const styles = getComputedStyle(document.documentElement);
    ctx.clearRect(0, 0, w, h);

    const dur = totalDuration();
    if (!dur) return;

    // Selected range
    if (state.valid && state.end > state.start) {
      const x1 = (state.start / dur) * w;
      const x2 = (state.end / dur) * w;
      ctx.fillStyle = styles.getPropertyValue("--mint").trim() || "#d3eddf";
      ctx.fillRect(x1, 0, Math.max(2, x2 - x1), h);
      ctx.fillStyle = styles.getPropertyValue("--green").trim() || "#14644a";
      ctx.fillRect(x1, 0, Math.max(2, 2 * dpr), h);
      ctx.fillRect(Math.max(0, x2 - 2 * dpr), 0, Math.max(2, 2 * dpr), h);
    }

    // Chapter markers
    const chapters = (state.youtube && state.youtube.chapters) || [];
    ctx.fillStyle = styles.getPropertyValue("--dim").trim() || "#52675b";
    for (const ch of chapters) {
      if (ch.start_time > 0 && ch.start_time < dur) {
        const cx = (ch.start_time / dur) * w;
        ctx.fillRect(cx, 0, Math.max(1, dpr), h);
      }
    }

    // Playhead
    const px = Math.min(w - 2 * dpr, Math.max(0, (state.position / dur) * w));
    ctx.fillStyle = styles.getPropertyValue("--ink").trim() || "#14271f";
    ctx.fillRect(px, 0, Math.max(2, 2 * dpr), h);
  }

  function renderChapters() {
    const container = $("chapters");
    const chapters = (state.youtube && state.youtube.chapters) || [];
    container.replaceChildren();

    if (!chapters.length) {
      $("chapter-note").textContent = "No chapters available.";
      container.hidden = true;
      return;
    }

    $("chapter-note").textContent = "Click a chapter to jump and set range.";
    container.hidden = false;

    for (const ch of chapters) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chapter-row";
      btn.dataset.start = String(ch.start_time);
      btn.dataset.end = String(ch.end_time);

      const startEl = document.createElement("small");
      startEl.className = "time";
      startEl.textContent = U.stamp(ch.start_time);

      const titleEl = document.createElement("span");
      titleEl.className = "ch-title";
      titleEl.textContent = ch.title || "Chapter";
      titleEl.title = ch.title || "Chapter";

      const lenEl = document.createElement("small");
      lenEl.className = "time";
      lenEl.textContent = U.stamp(ch.end_time - ch.start_time);

      btn.append(startEl, titleEl, lenEl);
      btn.addEventListener("click", () => {
        if (state.busy) return;
        const dur = totalDuration();
        if (dur && ch.end_time > dur + 0.002) {
          setStatus("range-error", "This chapter extends beyond the loaded video.", true);
          return;
        }
        setRange(ch.start_time, ch.end_time, true);
      });
      container.append(btn);
    }
  }

  function render() {
    const isYtMode = state.mode === "youtube";
    const dur = totalDuration();
    const { duration, raw, effective } = U.estimateClipSize({
      duration: state.valid ? state.end - state.start : 0,
      preset: state.preset,
      limit: limitValue(),
      fit: state.fit,
    });
    const tooLarge = raw > limitValue() || state.exportTooLarge;
    const mediaReady = usingLocal() ? Boolean(state.local) : Boolean(state.youtube && state.youtube.ready);
    const playing = usingLocal() ? !video.paused : Boolean(state.youtube && !state.youtube.paused);

    $("youtube-mode").setAttribute("aria-pressed", String(isYtMode));
    $("local-mode").setAttribute("aria-pressed", String(!isYtMode));
    $("youtube-mode").disabled = state.busy;
    $("local-mode").disabled = state.busy;
    $("youtube-form").hidden = !isYtMode;
    $("local-tools").hidden = isYtMode;
    $("url").disabled = state.busy;
    $("load-url").disabled = state.busy;
    $("pick").disabled = state.busy;

    $("file-info").textContent = state.local ? `${state.local.name} · ${U.sizeLabel(state.local.bytes)}` : "";

    // Preview stage vs local <video>
    $("stage").hidden = usingLocal();
    video.hidden = !usingLocal();

    if (!usingLocal()) {
      if (state.youtube) {
        $("stage-title").textContent = state.youtube.title || "YouTube video";
        $("stage-subtitle").textContent = state.youtube.adPlaying
          ? "Ad is playing — wait for the video to resume."
          : state.youtube.ready
            ? "Synced with active YouTube tab."
            : "Loading YouTube player…";
        $("stage-actions").hidden = false;
        $("watch").href = `${state.youtube.url}&t=${Math.floor(state.start)}s`;
      } else {
        $("stage-title").textContent = isYtMode ? "Open a YouTube video" : "Choose a local video file";
        $("stage-subtitle").textContent = isYtMode
          ? "Switch to a YouTube tab or paste a URL above."
          : "Open an MP4, WebM, MOV, or Snipping Tool recording.";
        $("stage-actions").hidden = true;
      }
    }

    // Transport
    $("play").disabled = !mediaReady || state.busy;
    $("play").textContent = playing ? "Pause" : "Play";
    $("play-selection").disabled = !mediaReady || !state.valid || state.busy;
    $("seek").disabled = !mediaReady || state.busy;
    if (dur > 0) {
      $("seek").max = String(dur);
      if (!state.draggingSeek) $("seek").value = String(Math.min(dur, state.position));
    }
    $("clock").textContent = `${U.stamp(state.position)} / ${U.stamp(dur)}`;

    // Range
    $("start").disabled = $("end").disabled = !hasSource() || state.busy;
    $("mark-start").disabled = $("mark-end").disabled = !mediaReady || state.busy;
    $("duration").textContent = state.valid && duration ? `${U.stamp(duration)} selected` : "";

    // Chapters highlight
    for (const btn of $("chapters").children) {
      const s = Number(btn.dataset.start);
      const e = Number(btn.dataset.end);
      btn.disabled = state.busy;
      btn.setAttribute(
        "aria-pressed",
        String(state.valid && Math.abs(s - state.start) < 0.01 && Math.abs(e - state.end) < 0.01)
      );
    }

    // Share
    $("link-panel").hidden = !isYtMode;
    $("copy").disabled = !state.youtube || !state.valid || state.busy;
    $("link-note").textContent = state.youtube
      ? `Includes a link from ${U.stamp(Math.floor(state.start))} and a link to the full video.`
      : "Load a YouTube video to copy links to the clip start and full video.";

    // Export
    $("attach-row").hidden = !(isYtMode && state.youtube && !state.local);
    $("attach-file").disabled = state.busy;
    for (const key of ["standard", "gameplay"]) {
      $(key).setAttribute("aria-pressed", String(state.preset === key));
      $(key).disabled = state.busy;
    }
    $("limit").disabled = state.busy;

    $("standard-size").textContent = duration ? `~${U.sizeLabel(duration * 200_000)}` : "~6 MB / 30 sec";
    $("gameplay-size").textContent = duration
      ? `~${U.sizeLabel(duration * 266_667)}–${U.sizeLabel(duration * 400_000)}`
      : "~8–12 MB / 30 sec";

    $("estimate").textContent = duration && state.valid ? `~${U.sizeLabel(effective)}` : "—";
    $("quality").textContent = `${state.fit && limitValue() === 64_000_000 ? "Up to 480p" : "Up to 720p"} · 30 fps`;

    const selectedLimitInfo = U.LIMITS.find((l) => l.value === limitValue()) || U.LIMITS[0];
    $("fit-panel").hidden = !hasSource() || !tooLarge;
    $("fit-message").textContent = state.fit
      ? "Quality adjusted to fit the selected limit."
      : `Over the ${selectedLimitInfo.shortLabel} attachment limit.`;
    $("fit").disabled = state.fit || state.busy;
    $("trim").disabled = state.busy;

    const canExport =
      mediaReady &&
      state.valid &&
      duration >= U.MIN_CLIP_DURATION &&
      !state.busy &&
      (!tooLarge || state.fit);
    $("export").disabled = !canExport;
    $("export").textContent = usingLocal() ? "Export MP4" : "Record & Export MP4";

    $("reveal").hidden = !state.lastDownloadId;
    paintTrack();
  }

  // --- YouTube tab communication ---
  async function sendToYouTubeTab(tabId, message) {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch (err) {
      // If content script wasn't injected yet (e.g. tab opened before extension install), inject it now
      if (err && /Receiving end does not exist|Could not establish connection/i.test(err.message || "")) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId },
            files: ["lib/mp4-muxer.js", "lib/clip-utils.js", "lib/clip-encoder.js", "content.js", "overlay.js"],
          });
          return await chrome.tabs.sendMessage(tabId, message);
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  async function syncActiveYouTubeTab() {
    if (state.mode !== "youtube" || state.busy) return;
    try {
      const normalTabs = await chrome.tabs.query({ windowType: "normal" });
      const activeYouTube = normalTabs.find((t) => t.active && t.id && t.url && U.canonicalYouTubeUrl(t.url));
      const anyYouTube = normalTabs.find((t) => t.id && t.url && U.canonicalYouTubeUrl(t.url));
      const tab = activeYouTube || (isFullTab ? anyYouTube : null);

      if (!tab || !tab.id || !tab.url || !U.canonicalYouTubeUrl(tab.url)) {
        if (!state.local && state.youtube) {
          state.activeTabId = null;
          state.youtube = null;
          state.lastVideoId = null;
          state.position = 0;
          state.valid = false;
          renderChapters();
          render();
        }
        return;
      }

      state.activeTabId = tab.id;
      const parsed = U.canonicalYouTubeUrl(tab.url);
      const videoChanged = parsed.videoId !== state.lastVideoId;
      const resp = await sendToYouTubeTab(tab.id, {
        type: "GET_STATE",
        includeChapters: videoChanged || !(state.youtube && state.youtube.chapters),
      });
      if (!resp || !resp.onYouTube) return;

      const prevChapters = state.youtube && state.youtube.videoId === resp.videoId ? state.youtube.chapters : [];
      state.youtube = {
        ...resp,
        chapters: Array.isArray(resp.chapters) ? resp.chapters : prevChapters,
      };

      if (videoChanged) {
        state.lastVideoId = resp.videoId;
        if (!state.local) {
          const defaultEnd = resp.duration > 0 ? Math.min(30, Math.round(resp.duration * 1000) / 1000) : 30;
          setRange(0, defaultEnd);
          setStatus("source-status", "");
        }
        renderChapters();
      } else if (!state.local && resp.duration > 0 && state.end > resp.duration + 0.5) {
        setRange(0, Math.min(30, Math.round(resp.duration * 1000) / 1000));
      }

      if (!state.local) {
        state.position = resp.currentTime || 0;
      }
      render();
    } catch {
      // Ignore transient tab query errors
    }
  }

  function seekTo(seconds) {
    state.position = seconds;
    if (usingLocal()) {
      video.currentTime = seconds;
    } else if (state.activeTabId) {
      sendToYouTubeTab(state.activeTabId, { type: "SEEK", time: seconds });
    }
    render();
  }

  // --- Local video file handling ---
  function unloadLocal() {
    if (state.local && state.local.objectUrl) {
      URL.revokeObjectURL(state.local.objectUrl);
    }
    state.local = null;
    state.localPlayingSelection = false;
    video.pause();
    video.removeAttribute("src");
    video.load();
  }

  function loadLocalFile(file, keepYouTubeRange = false) {
    if (!file) return;
    unloadLocal();
    const objectUrl = URL.createObjectURL(file);
    video.src = objectUrl;
    setStatus("source-status", `Opening ${file.name}…`);

    const onMeta = () => {
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("error", onErr);
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      if (!duration) {
        unloadLocal();
        setStatus("source-status", "Could not determine video duration. Try an MP4 or WebM file.", true);
        render();
        return;
      }
      state.local = {
        file,
        name: file.name,
        bytes: file.size,
        duration,
        objectUrl,
      };
      const canKeep = keepYouTubeRange && state.valid && state.start < state.end && state.end <= duration + 0.01;
      const start = canKeep ? state.start : 0;
      const end = canKeep ? state.end : Math.min(30, Math.round(duration * 1000) / 1000);
      setRange(start, end, true);
      setStatus("source-status", keepYouTubeRange ? "Local source attached. Check the selected range in the preview." : "");
      render();
    };

    const onErr = () => {
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("error", onErr);
      unloadLocal();
      setStatus("source-status", "Chrome could not preview this video format. Try an H.264 MP4 or WebM.", true);
      render();
    };

    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("error", onErr);
  }

  // --- Event listeners ---
  $("youtube-mode").addEventListener("click", () => {
    if (state.mode === "youtube" || state.busy) return;
    state.mode = "youtube";
    unloadLocal();
    state.lastVideoId = null;
    clearExportState();
    setStatus("source-status", "");
    render();
    syncActiveYouTubeTab();
  });

  $("local-mode").addEventListener("click", () => {
    if (state.mode === "local" || state.busy) return;
    state.mode = "local";
    state.youtube = null;
    state.lastVideoId = null;
    state.activeTabId = null;
    unloadLocal();
    state.start = state.end = state.position = 0;
    state.valid = false;
    $("start").value = $("end").value = "0:00";
    clearExportState();
    setStatus("source-status", "");
    renderChapters();
    render();
  });

  $("youtube-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const parsed = U.canonicalYouTubeUrl($("url").value);
    if (!parsed) {
      setStatus("source-status", "Paste a valid YouTube video URL (watch, Shorts, live, or youtu.be).", true);
      return;
    }
    unloadLocal();
    setStatus("source-status", "Opening YouTube video…");
    await chrome.runtime.sendMessage({ type: "NAVIGATE_YOUTUBE", url: parsed.url });
    state.lastVideoId = null;
    setTimeout(syncActiveYouTubeTab, 1200);
  });

  let pendingAttach = false;
  $("pick").addEventListener("click", () => {
    pendingAttach = false;
    $("file-input").value = "";
    $("file-input").click();
  });

  $("attach-file").addEventListener("click", () => {
    pendingAttach = true;
    $("file-input").value = "";
    $("file-input").click();
  });

  $("file-input").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) loadLocalFile(file, pendingAttach);
  });

  $("play").addEventListener("click", () => {
    if (usingLocal()) {
      state.localPlayingSelection = false;
      if (video.paused) video.play().catch(() => {});
      else video.pause();
      render();
    } else if (state.activeTabId) {
      sendToYouTubeTab(state.activeTabId, { type: "TOGGLE_PLAY" });
    }
  });

  $("play-selection").addEventListener("click", () => {
    if (!state.valid) return;
    if (usingLocal()) {
      video.currentTime = state.start;
      state.localPlayingSelection = true;
      video.play().catch(() => {});
      render();
    } else if (state.activeTabId) {
      sendToYouTubeTab(state.activeTabId, {
        type: "PLAY_SELECTION",
        start: state.start,
        end: state.end,
      });
    }
  });

  $("seek").addEventListener("pointerdown", () => { state.draggingSeek = true; });
  $("seek").addEventListener("pointerup", () => { state.draggingSeek = false; });
  $("seek").addEventListener("input", () => {
    state.localPlayingSelection = false;
    seekTo(Number($("seek").value));
  });

  $("track").addEventListener("click", (e) => {
    const dur = totalDuration();
    if (!dur || state.busy) return;
    const rect = $("track").getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * dur);
  });

  $("mark-start").addEventListener("click", () => {
    $("start").value = U.stamp(state.position);
    validateRangeFromInputs();
  });

  $("mark-end").addEventListener("click", () => {
    $("end").value = U.stamp(state.position);
    validateRangeFromInputs();
  });

  for (const id of ["start", "end"]) {
    $(id).addEventListener("change", validateRangeFromInputs);
    $(id).addEventListener("keydown", (e) => {
      if (e.key === "Enter") $(id).blur();
    });
  }

  video.addEventListener("timeupdate", () => {
    if (!usingLocal()) return;
    state.position = video.currentTime;
    if (state.localPlayingSelection && video.currentTime >= state.end) {
      video.pause();
      video.currentTime = state.end;
      state.localPlayingSelection = false;
    }
    render();
  });

  for (const evt of ["play", "pause", "ended"]) {
    video.addEventListener(evt, () => {
      if (evt !== "play") state.localPlayingSelection = false;
      render();
    });
  }

  $("copy").addEventListener("click", async () => {
    if (!state.youtube || !state.valid) return;
    const text = U.formatShareText({
      title: state.youtube.title,
      url: state.youtube.url,
      start: state.start,
    });
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copy-status", "Share text copied with the full video link.");
    } catch {
      $("copy-fallback").hidden = false;
      $("copy-fallback").value = text;
      $("copy-fallback").select();
      setStatus("copy-status", "Press Ctrl+C to copy the selected share text.");
    }
  });

  for (const key of ["standard", "gameplay"]) {
    $(key).addEventListener("click", () => {
      state.preset = key;
      clearExportState();
      render();
    });
  }

  $("limit").addEventListener("change", () => {
    clearExportState();
    render();
  });

  $("fit").addEventListener("click", () => {
    state.fit = true;
    state.exportTooLarge = false;
    render();
  });

  $("trim").addEventListener("click", () => {
    $("end").focus();
    $("end").select();
  });

  function updateProgressUI({ percent, elapsed, total, finalizing }) {
    $("progress-wrap").hidden = false;
    $("progress-fill").style.width = `${Math.max(0, Math.min(100, percent || 0))}%`;
    $("progress-text").textContent = finalizing
      ? "Finalizing MP4…"
      : `Recording clip… ${U.stamp(elapsed || 0)} / ${U.stamp(total || 0)} (${percent || 0}%)`;
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === "EXPORT_PROGRESS" && state.busy) {
      updateProgressUI(msg);
    } else if (msg.type === "DOWNLOAD_TRACKED" && msg.downloadId) {
      state.lastDownloadId = msg.downloadId;
      render();
    }
  });

  $("cancel-export").addEventListener("click", () => {
    if (state.localAbort) {
      state.localAbort.abort();
    } else if (state.activeTabId) {
      sendToYouTubeTab(state.activeTabId, { type: "CANCEL_RECORD" });
    }
  });

  $("export").addEventListener("click", async () => {
    if (state.busy || !state.valid) return;
    state.busy = true;
    state.lastDownloadId = null;
    state.exportTooLarge = false;
    $("progress-wrap").hidden = false;
    $("progress-fill").style.width = "0%";
    $("progress-text").textContent = "Starting export…";
    setStatus("export-status", "");
    render();

    try {
      if (usingLocal()) {
        state.localAbort = new AbortController();
        const filename = U.sanitizeFilename(state.local.name);
        const result = await window.ClipEncoder.encodeClip({
          video,
          start: state.start,
          end: state.end,
          preset: state.preset,
          limit: limitValue(),
          fit: state.fit,
          maxRetries: 3,
          signal: state.localAbort.signal,
          onProgress: updateProgressUI,
        });

        const url = URL.createObjectURL(result.blob);
        const downloadId = await new Promise((resolve, reject) => {
          chrome.downloads.download({ url, filename, saveAs: true }, (id) => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else resolve(id);
          });
        });
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        state.lastDownloadId = downloadId;
        setStatus("export-status", `${filename} · Actual size ${U.sizeLabel(result.bytes)}`);
      } else {
        if (!state.activeTabId) throw new Error("No active YouTube tab connected.");
        const resp = await sendToYouTubeTab(state.activeTabId, {
          type: "START_RECORD",
          title: state.youtube.title,
          start: state.start,
          end: state.end,
          preset: state.preset,
          limit: limitValue(),
          fit: state.fit,
        });
        if (!resp || !resp.ok) {
          throw new Error((resp && resp.error) || "Could not record clip from YouTube tab.");
        }
        setStatus("export-status", `${resp.name} · Actual size ${U.sizeLabel(resp.bytes)}`);
      }
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      if (/exceeded the selected limit/i.test(message)) {
        state.exportTooLarge = true;
        state.fit = false;
      }
      setStatus("export-status", message, true);
    } finally {
      state.busy = false;
      state.localAbort = null;
      $("progress-wrap").hidden = true;
      render();
    }
  });

  $("reveal").addEventListener("click", () => {
    chrome.runtime.sendMessage({
      type: "SHOW_IN_FOLDER",
      downloadId: state.lastDownloadId,
    }).catch(() => {});
  });

  // React to tab switches & URL changes immediately
  if (chrome.tabs && chrome.tabs.onActivated) {
    chrome.tabs.onActivated.addListener(() => syncActiveYouTubeTab());
    chrome.tabs.onUpdated.addListener((_tabId, info) => {
      if (info.url || info.status === "complete") syncActiveYouTubeTab();
    });
  }

  window.addEventListener("resize", paintTrack);

  // Init
  initTheme();
  render();
  syncActiveYouTubeTab();
  setInterval(syncActiveYouTubeTab, 250);
})();
