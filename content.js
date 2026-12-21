/* YouTube content script: reads metadata/chapters/formats, controls playback, and fallback browser recording */
(function () {
  "use strict";

  if (window.__ytClipMakerLoaded) return;
  window.__ytClipMakerLoaded = true;

  const chapterCache = new Map();
  let selectionEnd = null;
  let activeAbort = null;

  function isShortsPage() {
    return /^\/shorts\//i.test(location.pathname);
  }

  function getActivePlayerElement() {
    if (isShortsPage()) {
      return (
        document.querySelector("ytd-reel-video-renderer[is-active] #shorts-player") ||
        document.querySelector("ytd-reel-video-renderer[is-active] .html5-video-player") ||
        document.querySelector("#shorts-player")
      );
    }
    return document.querySelector("#movie_player") || document.querySelector(".html5-video-player");
  }

  function getVideoElement() {
    if (isShortsPage()) {
      const activeReelVideo = document.querySelector("ytd-reel-video-renderer[is-active] video");
      if (activeReelVideo) return activeReelVideo;
      const videos = Array.from(document.querySelectorAll("video")).filter((v) => v.videoWidth > 0);
      const midY = window.innerHeight / 2;
      videos.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return Math.abs((ra.top + ra.bottom) / 2 - midY) - Math.abs((rb.top + rb.bottom) / 2 - midY);
      });
      if (videos[0]) return videos[0];
    }
    const main = document.querySelector("video.html5-main-video");
    if (main) return main;
    const videos = Array.from(document.querySelectorAll("video"));
    return videos.sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)[0] || null;
  }

  function isAdPlaying() {
    const player = getActivePlayerElement();
    return Boolean(player && (player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting")));
  }

  function isLiveStream() {
    if (isShortsPage()) return false;
    const player = getActivePlayerElement();
    if (!player) return false;
    const badge = player.querySelector(".ytp-live-badge");
    if (badge && badge.offsetParent !== null && !badge.hasAttribute("disabled")) {
      const style = getComputedStyle(badge);
      if (style.display !== "none" && style.visibility !== "hidden") {
        // Active live badge without a DVR/VOD finite duration or explicitly live
        const video = getVideoElement();
        if (!video || !Number.isFinite(video.duration)) return true;
      }
    }
    return false;
  }

  function getVideoTitle() {
    if (isShortsPage()) {
      const shortSelectors = [
        "ytd-reel-video-renderer[is-active] h2.title",
        "ytd-reel-video-renderer[is-active] yt-shorts-video-title-view-model",
        "ytd-reel-video-renderer[is-active] .ytShortsVideoTitleViewModelShortsVideoTitle",
      ];
      for (const sel of shortSelectors) {
        const el = document.querySelector(sel);
        if (el && el.textContent && el.textContent.trim()) {
          return el.textContent.replace(/\s+/g, " ").trim();
        }
      }
    }
    const selectors = [
      "h1.ytd-watch-metadata yt-formatted-string",
      "ytd-watch-metadata h1",
      "#title h1 yt-formatted-string",
      "ytd-reel-video-renderer[is-active] h2.title",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent && el.textContent.trim()) {
        return el.textContent.replace(/\s+/g, " ").trim();
      }
    }
    const raw = (document.title || "").replace(/\s*-\s*YouTube\s*$/i, "").replace(/^\(\d+\)\s*/, "").trim();
    return raw || "YouTube video";
  }

  function normalizeChapters(rawChapters, duration) {
    if (!Array.isArray(rawChapters) || !rawChapters.length) return [];
    const sorted = rawChapters
      .filter((c) => Number.isFinite(c.start_time) && c.start_time >= 0)
      .sort((a, b) => a.start_time - b.start_time);

    const deduped = [];
    for (const item of sorted) {
      if (!deduped.length || Math.abs(item.start_time - deduped[deduped.length - 1].start_time) > 0.5) {
        deduped.push({
          title: String(item.title || "Chapter").replace(/\s+/g, " ").trim() || "Chapter",
          start_time: item.start_time,
          end_time: item.end_time,
        });
      }
    }

    const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
    const result = [];
    for (let i = 0; i < deduped.length; i++) {
      const start = deduped[i].start_time;
      let end = deduped[i].end_time;
      if (!Number.isFinite(end) || end <= start) {
        end = i + 1 < deduped.length ? deduped[i + 1].start_time : total;
      }
      if (total > 0) end = Math.min(end, total);
      if (end > start) {
        result.push({
          title: deduped[i].title,
          start_time: Math.round(start * 1000) / 1000,
          end_time: Math.round(end * 1000) / 1000,
        });
      }
    }
    return result;
  }

  function extractChaptersFromDescription(description, duration) {
    if (!description || typeof description !== "string") return [];
    const lines = description.split(/\r?\n/);
    const raw = [];
    const pattern = /^(?:\s*[-•*[(]?\s*)?(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)\s*[)\]]?\s*[-–—:|]?\s*(.+)$/;
    for (const line of lines) {
      const match = pattern.exec(line.trim());
      if (!match) continue;
      const h = match[1] ? Number(match[1]) : 0;
      const m = Number(match[2]);
      const s = Number(match[3]);
      const title = match[4].replace(/^[-–—:|•\s]+/, "").trim();
      if (title) {
        raw.push({ start_time: h * 3600 + m * 60 + s, title });
      }
    }
    if (raw.length < 2) return [];
    return normalizeChapters(raw, duration);
  }

  function extractChaptersFromDom(duration) {
    const raw = [];
    const items = document.querySelectorAll("ytd-macro-markers-list-item-renderer");
    for (const item of items) {
      const timeEl = item.querySelector("#time");
      const titleEl = item.querySelector("h4.macro-markers, #details h4");
      if (!timeEl) continue;
      const start = window.ClipUtils.parseTime(timeEl.textContent || "");
      if (Number.isFinite(start)) {
        raw.push({
          title: (titleEl && titleEl.textContent) || "Chapter",
          start_time: start,
        });
      }
    }
    if (raw.length >= 2) return normalizeChapters(raw, duration);

    const descEl = document.querySelector("#description-inline-expander, ytd-text-inline-expander, #description");
    if (descEl && descEl.innerText) {
      const fromDesc = extractChaptersFromDescription(descEl.innerText, duration);
      if (fromDesc.length >= 2) return fromDesc;
    }
    return [];
  }

  function extractJsonAfter(html, marker) {
    const idx = html.indexOf(marker);
    if (idx === -1) return null;
    const start = html.indexOf("{", idx + marker.length);
    if (start === -1) return null;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < html.length; i++) {
      const ch = html[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(start, i + 1));
            } catch {
              return null;
            }
          }
        }
      }
    }
    return null;
  }

  function readYtText(obj) {
    if (!obj) return "";
    if (typeof obj === "string") return obj;
    if (typeof obj.simpleText === "string") return obj.simpleText;
    if (Array.isArray(obj.runs)) return obj.runs.map((r) => (r && r.text ? r.text : "")).join("");
    return "";
  }

  function walkForChapters(node, out, seen) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walkForChapters(item, out, seen);
      return;
    }
    if (node.chapterRenderer) {
      const c = node.chapterRenderer;
      const title = readYtText(c.title).trim();
      const ms = Number(c.timeRangeStartMillis);
      if (title && Number.isFinite(ms) && ms >= 0) {
        const key = `${Math.round(ms / 1000)}:${title}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ title, start_time: ms / 1000 });
        }
      }
    }
    if (node.macroMarkersListItemRenderer) {
      const m = node.macroMarkersListItemRenderer;
      const title = readYtText(m.title).trim();
      const start = window.ClipUtils.parseTime(readYtText(m.timeDescription).trim());
      if (title && Number.isFinite(start) && start >= 0) {
        const key = `${Math.round(start)}:${title}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ title, start_time: start });
        }
      }
    }
    if (node.markersList && Array.isArray(node.markersList.markers)) {
      for (const mk of node.markersList.markers) {
        if (!mk || typeof mk !== "object") continue;
        const startMs = Number(mk.startMillis);
        const durMs = Number(mk.durationMillis);
        const title = readYtText(mk.title).trim();
        if (title && Number.isFinite(startMs) && startMs >= 0) {
          const key = `${Math.round(startMs / 1000)}:${title}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push({
              title,
              start_time: startMs / 1000,
              end_time: Number.isFinite(durMs) && durMs > 0 ? (startMs + durMs) / 1000 : undefined,
            });
          }
        }
      }
    }
    for (const val of Object.values(node)) {
      if (val && typeof val === "object") walkForChapters(val, out, seen);
    }
  }

  function extractChaptersFromHtml(html, duration) {
    const initialData =
      extractJsonAfter(html, "var ytInitialData =") ||
      extractJsonAfter(html, 'window["ytInitialData"] =') ||
      extractJsonAfter(html, "ytInitialData =");

    if (initialData) {
      const found = [];
      walkForChapters(initialData, found, new Set());
      if (found.length >= 2) {
        return normalizeChapters(found, duration);
      }
    }

    const playerResp =
      extractJsonAfter(html, "var ytInitialPlayerResponse =") ||
      extractJsonAfter(html, "ytInitialPlayerResponse =");
    const desc = playerResp && playerResp.videoDetails && playerResp.videoDetails.shortDescription;
    if (desc) {
      const fromDesc = extractChaptersFromDescription(desc, duration);
      if (fromDesc.length >= 2) return fromDesc;
    }
    return [];
  }

  async function getChapters(videoId, duration) {
    if (!videoId) return [];
    const video = getVideoElement();
    const liveDur = duration || (video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0);

    // 1. Live MAIN-world player/SPA chapter data (verified against expected videoId)
    try {
      const res = await chrome.runtime.sendMessage({ type: "GET_YT_CHAPTERS", videoId });
      if (res && res.videoMatch !== false && Array.isArray(res.raw) && res.raw.length >= 2) {
        const effDur = liveDur || res.duration || 0;
        const normalized = normalizeChapters(res.raw, effDur);
        if (normalized.length) {
          chapterCache.set(videoId, normalized);
          return normalized;
        }
      }
    } catch {}

    // 2. Fallback: DOM / cache / same-origin HTML fetch
    const domChapters = extractChaptersFromDom(liveDur);
    if (domChapters.length) {
      chapterCache.set(videoId, domChapters);
      return domChapters;
    }
    if (chapterCache.has(videoId)) {
      const cached = chapterCache.get(videoId);
      if (cached.length) return normalizeChapters(cached, liveDur);
    }
    try {
      const resp = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
        credentials: "same-origin",
      });
      if (resp.ok) {
        const html = await resp.text();
        const found = extractChaptersFromHtml(html, liveDur);
        if (found.length) {
          chapterCache.set(videoId, found);
          return found;
        }
      }
    } catch {}
    return [];
  }

  // Enforce selection playback auto-pause
  setInterval(() => {
    if (selectionEnd === null) return;
    const video = getVideoElement();
    if (!video || video.paused) {
      selectionEnd = null;
      return;
    }
    if (video.currentTime >= selectionEnd) {
      video.pause();
      video.currentTime = selectionEnd;
      selectionEnd = null;
    }
  }, 50);

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 30_000);
  }

  async function recordSelection({ title, start, end, preset, limit, fit, onProgress }) {
    const video = getVideoElement();
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
      throw new Error("No playable YouTube video found on this tab.");
    }
    if (isAdPlaying()) {
      throw new Error("Wait for the YouTube ad to finish before recording a clip.");
    }
    if (activeAbort) {
      throw new Error("A recording is already in progress.");
    }

    selectionEnd = null;
    activeAbort = new AbortController();
    const filename = window.ClipUtils.sanitizeFilename(title || getVideoTitle());

    try {
      const result = await window.ClipEncoder.encodeClip({
        video,
        start,
        end,
        preset,
        limit,
        fit,
        maxRetries: 1,
        signal: activeAbort.signal,
        onProgress: (progress) => {
          if (onProgress) onProgress(progress);
          chrome.runtime.sendMessage({ type: "EXPORT_PROGRESS", ...progress }).catch(() => {});
        },
      });

      await chrome.runtime.sendMessage({ type: "EXPECT_CLIP_DOWNLOAD", filename }).catch(() => {});
      triggerBlobDownload(result.blob, filename);
      return {
        ok: true,
        name: filename,
        bytes: result.bytes,
        width: result.width,
        height: result.height,
      };
    } finally {
      activeAbort = null;
    }
  }

  function cancelRecord() {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
  }

  function getCurrentState() {
    const parsed = window.ClipUtils.canonicalYouTubeUrl(location.href);
    const video = getVideoElement();
    const duration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const adPlaying = isAdPlaying();
    const live = isLiveStream();
    return {
      onYouTube: Boolean(parsed),
      isShorts: isShortsPage(),
      videoId: parsed ? parsed.videoId : null,
      url: parsed ? parsed.url : null,
      title: parsed ? getVideoTitle() : "",
      duration,
      currentTime: video && Number.isFinite(video.currentTime) ? video.currentTime : 0,
      paused: video ? video.paused : true,
      previewing: selectionEnd !== null && Boolean(video && !video.paused),
      ready: Boolean(video && duration > 0 && !adPlaying && !live),
      adPlaying,
      isLive: live,
    };
  }

  async function getAvailableFormats(videoId) {
    try {
      const res = await chrome.runtime.sendMessage({ type: "GET_YT_FORMATS", videoId });
      if (res && Array.isArray(res.qualities)) return res;
    } catch {}
    return { ready: false, qualities: [], has60fps: false, fps60Qualities: [] };
  }

  // Expose isolated-world bridge for overlay.js
  window.__ytClipMakerBridge = {
    getVideoElement,
    getCurrentState,
    getChapters,
    getAvailableFormats,
    togglePlay() {
      const video = getVideoElement();
      selectionEnd = null;
      if (video) {
        if (video.paused) video.play().catch(() => {});
        else video.pause();
      }
      return Boolean(video);
    },
    seek(time) {
      const video = getVideoElement();
      selectionEnd = null;
      if (video && Number.isFinite(time)) {
        video.currentTime = Math.max(0, Math.min(video.duration || Infinity, time));
      }
      return Boolean(video);
    },
    playSelection(start, end) {
      const video = getVideoElement();
      if (video && Number.isFinite(start) && Number.isFinite(end) && end > start) {
        video.currentTime = start;
        selectionEnd = end;
        video.play().catch(() => {});
        return true;
      }
      return false;
    },
    stopSelection() {
      const video = getVideoElement();
      selectionEnd = null;
      if (video && !video.paused) video.pause();
    },
    recordSelection,
    cancelRecord,
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === "TOGGLE_OVERLAY") {
      if (window.__ytClipMakerOverlay) {
        window.__ytClipMakerOverlay.toggle();
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false });
      }
      return;
    }

    if (msg.type === "GET_STATE") {
      const state = getCurrentState();
      if (msg.includeChapters && state.videoId) {
        getChapters(state.videoId, state.duration).then((chapters) => {
          sendResponse({ ...state, chapters });
        });
        return true;
      }
      sendResponse(state);
      return;
    }

    if (msg.type === "TOGGLE_PLAY") {
      sendResponse({ ok: window.__ytClipMakerBridge.togglePlay() });
      return;
    }

    if (msg.type === "SEEK") {
      sendResponse({ ok: window.__ytClipMakerBridge.seek(msg.time) });
      return;
    }

    if (msg.type === "PLAY_SELECTION") {
      sendResponse({ ok: window.__ytClipMakerBridge.playSelection(msg.start, msg.end) });
      return;
    }

    if (msg.type === "CANCEL_RECORD") {
      cancelRecord();
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === "START_RECORD") {
      recordSelection(msg)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }));
      return true;
    }
  });
})();
