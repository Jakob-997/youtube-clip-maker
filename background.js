/* Background service worker for YouTube Clip Maker (All Chromium Browsers + Fast Native Host) */
"use strict";

const NATIVE_HOST = "com.ytclipmaker.host";
const CONTENT_FILES = [
  "lib/mp4-muxer.js",
  "lib/clip-utils.js",
  "lib/clip-encoder.js",
  "content.js",
  "overlay.js",
];
const UNIVERSAL_FILES = [
  "lib/mp4-muxer.js",
  "lib/clip-utils.js",
  "lib/clip-encoder.js",
  "universal-overlay.js",
];

let lastClipDownloadId = null;
let expectedClipFilename = null;
let companionWindowId = null;
let activeNativePort = null;
let cancelRequested = false;

// Track real HLS (.m3u8), DASH (.mpd), and direct MP4/WebM media URLs per tab
const tabMediaMap = new Map();
const pendingHeadersMap = new Map();

function classifyMediaUrl(url, contentType = "") {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  // Skip YouTube internal playback chunks (yt-dlp handles YouTube page URLs natively)
  if (/(?:googlevideo\.com|youtube\.com\/videoplayback)/i.test(url)) return null;
  // Skip tiny individual media segments
  if (/\.(?:ts|m4s|cmfv|cmfa|vtt|srt|jpg|jpeg|png|webp|gif|svg|css|js)(?:$|\?)/i.test(url)) return null;
  if (/(?:\/seg[-_]?\d|\/chunk[-_]?\d|init\.mp4|range=\d)/i.test(url)) return null;

  const ct = String(contentType || "").toLowerCase();
  if (/\.m3u8(?:$|\?)/i.test(url) || ct.includes("mpegurl")) return "HLS";
  if (/\.mpd(?:$|\?)/i.test(url) || ct.includes("dash+xml")) return "DASH";
  if (/\.(?:mp4|m4v|mov|webm)(?:$|\?)/i.test(url) || ct.startsWith("video/")) return "MP4";
  return null;
}

function recordTabMedia(tabId, entry) {
  if (typeof tabId !== "number" || tabId < 0) return;
  let list = tabMediaMap.get(tabId);
  if (!list) {
    list = [];
    tabMediaMap.set(tabId, list);
  }
  const idx = list.findIndex((item) => item.url === entry.url);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...entry, ts: Date.now() };
  } else {
    list.unshift({ ...entry, ts: Date.now() });
    if (list.length > 12) list.length = 12;
  }
  // Prefer master playlists (HLS/DASH) ahead of generic files, most recent first
  list.sort((a, b) => {
    const score = (x) => (x.kind === "HLS" || x.kind === "DASH" ? 2 : 1);
    if (score(b) !== score(a)) return score(b) - score(a);
    return b.ts - a.ts;
  });
}

if (chrome.webRequest) {
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (details.tabId < 0) return;
      let referer = "";
      let userAgent = "";
      for (const h of details.requestHeaders || []) {
        const name = (h.name || "").toLowerCase();
        if (name === "referer") referer = h.value || "";
        else if (name === "user-agent") userAgent = h.value || "";
      }
      const kind = classifyMediaUrl(details.url);
      if (kind) {
        recordTabMedia(details.tabId, { url: details.url, referer, userAgent, kind });
      } else if (details.type === "media" || details.type === "xmlhttprequest" || details.type === "other") {
        pendingHeadersMap.set(details.requestId, { referer, userAgent });
        if (pendingHeadersMap.size > 400) {
          const firstKey = pendingHeadersMap.keys().next().value;
          pendingHeadersMap.delete(firstKey);
        }
      }
    },
    { urls: ["<all_urls>"] },
    ["requestHeaders", "extraHeaders"]
  );

  chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
      const hdrs = pendingHeadersMap.get(details.requestId);
      pendingHeadersMap.delete(details.requestId);
      if (details.tabId < 0) return;
      let contentType = "";
      for (const h of details.responseHeaders || []) {
        if ((h.name || "").toLowerCase() === "content-type") {
          contentType = h.value || "";
          break;
        }
      }
      const kind = classifyMediaUrl(details.url, contentType);
      if (kind) {
        recordTabMedia(details.tabId, {
          url: details.url,
          referer: (hdrs && hdrs.referer) || details.initiator || "",
          userAgent: (hdrs && hdrs.userAgent) || "",
          kind,
        });
      }
    },
    { urls: ["<all_urls>"] },
    ["responseHeaders"]
  );
}

chrome.tabs.onRemoved.addListener((tabId) => {
  tabMediaMap.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    tabMediaMap.delete(tabId);
  }
});

function isYouTubeUrl(url) {
  return Boolean(url && /^https?:\/\/(www\.|m\.|music\.)?youtube\.com\//i.test(url));
}

function isWebUrl(url) {
  return Boolean(url && /^https?:\/\//i.test(url));
}

async function openOverlayOnTab(tab, overrideUrl) {
  if (!tab || !tab.id) {
    await openCompanionWindow();
    return;
  }
  if (isYouTubeUrl(tab.url) && (!overrideUrl || isYouTubeUrl(overrideUrl))) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_OVERLAY" });
      return;
    } catch {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
        await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_OVERLAY" });
        return;
      } catch {}
    }
  } else if (isWebUrl(tab.url)) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_UNIVERSAL_OVERLAY", url: overrideUrl || tab.url });
      return;
    } catch {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: UNIVERSAL_FILES });
        await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_UNIVERSAL_OVERLAY", url: overrideUrl || tab.url });
        return;
      } catch {}
    }
  }
  await openCompanionWindow();
}

function registerContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "clip-download-video",
      title: "Clip / Download video",
      contexts: ["video", "page", "link"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    });
  });
}

chrome.runtime.onInstalled.addListener(registerContextMenus);
chrome.runtime.onStartup.addListener(registerContextMenus);

if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== "clip-download-video") return;
    const targetUrl =
      (info.srcUrl && isWebUrl(info.srcUrl) && info.srcUrl) ||
      (info.linkUrl && isWebUrl(info.linkUrl) && info.linkUrl) ||
      info.pageUrl ||
      (tab && tab.url);
    openOverlayOnTab(tab, targetUrl);
  });
}

async function openCompanionWindow() {
  if (companionWindowId !== null) {
    try {
      const existing = await chrome.windows.get(companionWindowId);
      if (existing && existing.id) {
        await chrome.windows.update(existing.id, { focused: true });
        return;
      }
    } catch {
      companionWindowId = null;
    }
  }
  const win = await chrome.windows.create({
    url: chrome.runtime.getURL("sidepanel.html"),
    type: "popup",
    width: 430,
    height: 820,
  });
  if (win && win.id) {
    companionWindowId = win.id;
  }
}

chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId === companionWindowId) {
    companionWindowId = null;
  }
});

// Clicking the toolbar icon opens the YouTube Clip card on YouTube,
// the Universal Video Downloader overlay on any other website,
// or the companion window on restricted browser pages (e.g. new tab / local files).
chrome.action.onClicked.addListener(async (tab) => {
  await openOverlayOnTab(tab);
});

chrome.downloads.onCreated.addListener((item) => {
  if (!item) return;
  const filename = (item.filename || "").toLowerCase();
  const url = (item.url || "").toLowerCase();
  if (
    expectedClipFilename &&
    (filename.endsWith(expectedClipFilename.toLowerCase()) ||
      url.startsWith("blob:http") ||
      url.startsWith("blob:chrome-extension://"))
  ) {
    lastClipDownloadId = item.id;
    chrome.runtime.sendMessage({ type: "DOWNLOAD_TRACKED", downloadId: item.id }).catch(() => {});
    chrome.tabs.query({ active: true, windowType: "normal" }, (tabs) => {
      for (const tab of tabs || []) {
        if (tab.id && isWebUrl(tab.url)) {
          chrome.tabs.sendMessage(tab.id, { type: "DOWNLOAD_TRACKED", downloadId: item.id }).catch(() => {});
        }
      }
    });
  }
});

async function getNetscapeCookies(targetUrl) {
  if (!chrome.cookies || !targetUrl || !/^https?:\/\//i.test(targetUrl)) return "";
  try {
    let list = [];
    if (isYouTubeUrl(targetUrl) || /^https?:\/\/youtu\.be\//i.test(targetUrl)) {
      list = await chrome.cookies.getAll({ domain: "youtube.com" });
    } else {
      list = await chrome.cookies.getAll({ url: targetUrl });
    }
    if (!list || !list.length) return "";
    const lines = ["# Netscape HTTP Cookie File"];
    for (const c of list) {
      if (!c || !c.name) continue;
      const domain = !c.hostOnly && !c.domain.startsWith(".") ? "." + c.domain : c.domain;
      const flag = domain.startsWith(".") ? "TRUE" : "FALSE";
      const path = c.path || "/";
      const secure = c.secure ? "TRUE" : "FALSE";
      const expiry = c.expirationDate ? Math.floor(c.expirationDate) : 0;
      lines.push(`${domain}\t${flag}\t${path}\t${secure}\t${expiry}\t${c.name}\t${c.value}`);
    }
    return lines.join("\n") + "\n";
  } catch {
    return "";
  }
}

async function runNativeClip(payload, senderTabId, sendResponse) {
  if (activeNativePort) {
    sendResponse({ ok: false, error: "Another download is already running." });
    return;
  }

  const cookiesTxt = await getNetscapeCookies(payload.url);

  let settled = false;
  let port;
  cancelRequested = false;

  try {
    port = chrome.runtime.connectNative(NATIVE_HOST);
  } catch (err) {
    sendResponse({
      ok: false,
      nativeUnavailable: true,
      error: err && err.message ? err.message : "Native host unavailable.",
    });
    return;
  }

  activeNativePort = port;

  const finish = (response) => {
    if (settled) return;
    settled = true;
    activeNativePort = null;
    try { port.disconnect(); } catch {}
    sendResponse(response);
  };

  port.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === "progress") {
      if (senderTabId) {
        chrome.tabs.sendMessage(senderTabId, {
          type: "FAST_CLIP_PROGRESS",
          percent: msg.percent || 0,
          stage: msg.stage || "Working…",
        }).catch(() => {});
      }
      return;
    }
    if (msg.type === "done" || typeof msg.ok === "boolean") {
      finish(msg);
    }
  });

  port.onDisconnect.addListener(() => {
    if (cancelRequested) {
      finish({ ok: false, cancelled: true, error: "Download cancelled." });
      return;
    }
    const errMsg = chrome.runtime.lastError ? chrome.runtime.lastError.message : "Fast downloader disconnected.";
    const unavailable = /not found|forbidden|exited/i.test(errMsg);
    finish({ ok: false, nativeUnavailable: unavailable, error: errMsg });
  });

  const capturedStreams = senderTabId && !isYouTubeUrl(payload.url)
    ? (tabMediaMap.get(senderTabId) || []).slice(0, 6)
    : [];

  port.postMessage({
    action: payload.fullVideo ? "full" : "clip",
    url: payload.url,
    fallbackUrl: payload.fallbackUrl || "",
    capturedStreams,
    cookiesTxt,
    title: payload.title,
    start: payload.start,
    end: payload.end,
    quality: payload.quality || "1080p",
    fps: payload.fps || 30,
    bitrateScale: payload.bitrateScale || 1.0,
    fitLimit: payload.fitLimit || null,
  });
}

function extractMainWorldChapters(expectedVideoId) {
  const readText = (obj) => {
    if (!obj) return "";
    if (typeof obj === "string") return obj;
    if (typeof obj.simpleText === "string") return obj.simpleText;
    if (Array.isArray(obj.runs)) return obj.runs.map((r) => (r && r.text ? r.text : "")).join("");
    return "";
  };

  const parseTime = (str) => {
    const parts = String(str || "").trim().split(":");
    if (parts.length < 2 || parts.length > 3) return NaN;
    let total = 0;
    for (const p of parts) {
      if (!/^\d+$/.test(p)) return NaN;
      total = total * 60 + Number(p);
    }
    return total;
  };

  const player = document.querySelector("#movie_player");
  const livePr = player && typeof player.getPlayerResponse === "function" ? player.getPlayerResponse() : null;
  const liveVideoId = livePr && livePr.videoDetails && livePr.videoDetails.videoId;
  const videoMatch = !expectedVideoId || !liveVideoId || liveVideoId === expectedVideoId;
  if (!videoMatch) {
    return { videoMatch: false, raw: [], duration: 0 };
  }

  const raw = [];
  const seen = new Set();
  const add = (title, startSec, endSec) => {
    const clean = String(title || "").replace(/\s+/g, " ").trim();
    if (!clean || !Number.isFinite(startSec) || startSec < 0) return;
    const key = `${Math.round(startSec)}:${clean}`;
    if (seen.has(key)) return;
    seen.add(key);
    raw.push({
      title: clean,
      start_time: startSec,
      end_time: Number.isFinite(endSec) && endSec > startSec ? endSec : undefined,
    });
  };

  const visited = new WeakSet();
  const walk = (node, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 24 || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) walk(node[i], depth + 1);
      return;
    }
    if (node.chapterRenderer) {
      const c = node.chapterRenderer;
      const ms = Number(c.timeRangeStartMillis);
      add(readText(c.title), ms / 1000);
    }
    if (node.macroMarkersListItemRenderer) {
      const m = node.macroMarkersListItemRenderer;
      add(readText(m.title), parseTime(readText(m.timeDescription)));
    }
    if (node.markersList && Array.isArray(node.markersList.markers)) {
      for (const mk of node.markersList.markers) {
        if (!mk || typeof mk !== "object") continue;
        const startMs = Number(mk.startMillis);
        const durMs = Number(mk.durationMillis);
        if (Number.isFinite(startMs)) {
          add(readText(mk.title), startMs / 1000, Number.isFinite(durMs) ? (startMs + durMs) / 1000 : undefined);
        }
      }
    }
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === "responseContext" || k === "trackingParams" || k === "thumbnails") continue;
      const v = node[k];
      if (v && typeof v === "object") walk(v, depth + 1);
    }
  };

  // 1. Live SPA data (verify currentWatchEndpoint videoId matches expectedVideoId)
  const app = document.querySelector("ytd-app");
  const appVid =
    app && app.data && app.data.endpoint && app.data.endpoint.watchEndpoint && app.data.endpoint.watchEndpoint.videoId;
  if (app && app.data && (!expectedVideoId || !appVid || appVid === expectedVideoId)) {
    walk(app.data);
  }
  if (raw.length < 2) {
    const flexy = document.querySelector("ytd-watch-flexy");
    const flexyVid = flexy && flexy.getAttribute("video-id");
    if (flexy && flexy.__data && (!expectedVideoId || !flexyVid || flexyVid === expectedVideoId)) {
      walk(flexy.__data);
    }
  }
  const initPrVid =
    window.ytInitialPlayerResponse &&
    window.ytInitialPlayerResponse.videoDetails &&
    window.ytInitialPlayerResponse.videoDetails.videoId;
  if (raw.length < 2 && window.ytInitialData && (!expectedVideoId || initPrVid === expectedVideoId)) {
    walk(window.ytInitialData);
  }

  // 2. Fallback: live playerResponse shortDescription timestamps
  if (raw.length < 2) {
    const pr = livePr || (initPrVid === expectedVideoId ? window.ytInitialPlayerResponse : null);
    const desc = pr && pr.videoDetails && pr.videoDetails.shortDescription;
    if (typeof desc === "string") {
      const pattern = /^(?:\s*[-•*[(]?\s*)?(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)\s*[)\]]?\s*[-–—:|]?\s*(.+)$/;
      for (const line of desc.split(/\r?\n/)) {
        const m = pattern.exec(line.trim());
        if (!m) continue;
        const sec = (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]);
        const title = m[4].replace(/^[-–—:|•\s]+/, "").trim();
        add(title, sec);
      }
    }
  }

  // 3. Fallback: DOM chapter items
  if (raw.length < 2) {
    for (const item of document.querySelectorAll("ytd-macro-markers-list-item-renderer")) {
      const t = item.querySelector("#time");
      const h = item.querySelector("h4.macro-markers, #details h4");
      if (t) add(h ? h.textContent : "Chapter", parseTime(t.textContent));
    }
  }

  const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
  const duration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  return { videoMatch: true, raw, duration };
}

function extractMainWorldFormats(expectedVideoId) {
  const tiers = [
    { id: "480p", min: 144, max: 599 },
    { id: "720p", min: 600, max: 899 },
    { id: "1080p", min: 900, max: 1259 },
    { id: "1440p", min: 1260, max: 1799 },
    { id: "4k", min: 1800, max: 9999 },
  ];
  const tierForDim = (dim) => {
    for (const t of tiers) {
      if (dim >= t.min && dim <= t.max) return t.id;
    }
    return null;
  };

  const foundQualities = new Set();
  const fps60Qualities = new Set();
  let has60fps = false;

  const isShorts = /^\/shorts\//i.test(location.pathname);
  const player = isShorts
    ? (document.querySelector("ytd-reel-video-renderer[is-active] #shorts-player") ||
       document.querySelector("#shorts-player") ||
       document.querySelector("#movie_player"))
    : document.querySelector("#movie_player");

  // Verify the live player has transitioned to expectedVideoId (avoid reading stale SPA data)
  const playerVideoData = player && typeof player.getVideoData === "function" ? player.getVideoData() : null;
  const playerVid = playerVideoData && playerVideoData.video_id;
  if (expectedVideoId && playerVid && playerVid !== expectedVideoId) {
    return { ready: false, qualities: [], has60fps: false, fps60Qualities: [] };
  }

  let pr = player && typeof player.getPlayerResponse === "function" ? player.getPlayerResponse() : null;
  const prVid = pr && pr.videoDetails && pr.videoDetails.videoId;
  if (expectedVideoId && prVid && prVid !== expectedVideoId) {
    pr = null;
  }
  if (!pr && window.ytInitialPlayerResponse) {
    const initVid =
      window.ytInitialPlayerResponse.videoDetails && window.ytInitialPlayerResponse.videoDetails.videoId;
    if (!expectedVideoId || initVid === expectedVideoId) {
      pr = window.ytInitialPlayerResponse;
    }
  }

  // 1. Live streamingData formats (gives exact width, height, fps)
  const sd = pr && pr.streamingData;
  const allFormats = [
    ...(sd && Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : []),
    ...(sd && Array.isArray(sd.formats) ? sd.formats : []),
  ];

  for (const f of allFormats) {
    if (!f || !f.width || !f.height) continue;
    if (f.mimeType && !/^video\//i.test(f.mimeType)) continue;
    const shortSide = Math.min(Number(f.width), Number(f.height));
    const tier = tierForDim(shortSide);
    if (!tier) continue;
    foundQualities.add(tier);
    if (Number(f.fps) >= 48) {
      has60fps = true;
      fps60Qualities.add(tier);
    }
  }

  // 2. Supplement / fallback: player.getAvailableQualityData()
  if (player && typeof player.getAvailableQualityData === "function") {
    try {
      const qData = player.getAvailableQualityData() || [];
      for (const item of qData) {
        if (!item || item.isPlayable === false) continue;
        const label = String(item.qualityLabel || "");
        const m = /(\d{3,4})p(?:(\d{2}))?/i.exec(label);
        if (!m) continue;
        const dim = Number(m[1]);
        const tier = tierForDim(dim);
        if (!tier) continue;
        foundQualities.add(tier);
        if (m[2] && Number(m[2]) >= 48) {
          has60fps = true;
          fps60Qualities.add(tier);
        }
      }
    } catch {}
  }

  const ordered = tiers.map((t) => t.id).filter((id) => foundQualities.has(id));
  return {
    ready: ordered.length > 0,
    qualities: ordered,
    has60fps,
    fps60Qualities: tiers.map((t) => t.id).filter((id) => fps60Qualities.has(id)),
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === "GET_YT_FORMATS") {
    const tabId = sender && sender.tab && sender.tab.id;
    if (!tabId) {
      sendResponse({ ready: false, qualities: [], has60fps: false, fps60Qualities: [] });
      return;
    }
    chrome.scripting.executeScript(
      { target: { tabId }, world: "MAIN", func: extractMainWorldFormats, args: [msg.videoId || ""] },
      (results) => {
        if (chrome.runtime.lastError || !results || !results[0] || !results[0].result) {
          sendResponse({ ready: false, qualities: [], has60fps: false, fps60Qualities: [] });
        } else {
          sendResponse(results[0].result);
        }
      }
    );
    return true;
  }

  if (msg.type === "GET_YT_CHAPTERS") {
    const tabId = sender && sender.tab && sender.tab.id;
    if (!tabId) {
      sendResponse({ videoMatch: true, raw: [], duration: 0 });
      return;
    }
    chrome.scripting.executeScript(
      { target: { tabId }, world: "MAIN", func: extractMainWorldChapters, args: [msg.videoId || ""] },
      (results) => {
        if (chrome.runtime.lastError || !results || !results[0] || !results[0].result) {
          sendResponse({ videoMatch: true, raw: [], duration: 0 });
        } else {
          sendResponse(results[0].result);
        }
      }
    );
    return true;
  }

  if (msg.type === "NATIVE_PING") {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST, { action: "ping" }, (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.ok) {
          sendResponse({ ok: false });
        } else {
          sendResponse(resp);
        }
      });
    } catch {
      sendResponse({ ok: false });
    }
    return true;
  }

  if (msg.type === "GET_CAPTURED_MEDIA") {
    const tabId = sender && sender.tab && sender.tab.id;
    sendResponse({ streams: tabId ? (tabMediaMap.get(tabId) || []) : [] });
    return;
  }

  if (msg.type === "FAST_PROBE") {
    const tabId = sender && sender.tab && sender.tab.id;
    const capturedStreams = tabId && !isYouTubeUrl(msg.url) ? (tabMediaMap.get(tabId) || []).slice(0, 6) : [];
    getNetscapeCookies(msg.url).then((cookiesTxt) => {
      try {
        chrome.runtime.sendNativeMessage(
          NATIVE_HOST,
          { action: "probe", url: msg.url, fallbackUrl: msg.fallbackUrl || "", capturedStreams, cookiesTxt },
          (resp) => {
            if (chrome.runtime.lastError || !resp || !resp.ok) {
              sendResponse({ ok: false, error: resp && resp.error ? resp.error : "" });
            } else {
              sendResponse(resp);
            }
          }
        );
      } catch {
        sendResponse({ ok: false });
      }
    });
    return true;
  }

  if (msg.type === "FAST_CLIP") {
    runNativeClip(msg, sender && sender.tab ? sender.tab.id : null, sendResponse);
    return true;
  }

  if (msg.type === "FAST_CLIP_CANCEL") {
    cancelRequested = true;
    if (activeNativePort) {
      try { activeNativePort.disconnect(); } catch {}
      activeNativePort = null;
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === "REVEAL_PATH") {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST, { action: "reveal", path: msg.path }, (resp) => {
        sendResponse(resp || { ok: false });
      });
    } catch {
      sendResponse({ ok: false });
    }
    return true;
  }

  if (msg.type === "EXPECT_CLIP_DOWNLOAD") {
    expectedClipFilename = msg.filename || null;
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === "SHOW_IN_FOLDER") {
    const id = msg.downloadId || lastClipDownloadId;
    if (!id) {
      sendResponse({ ok: false, error: "No recent export found." });
      return;
    }
    try {
      chrome.downloads.show(id);
      sendResponse({ ok: true });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
    return;
  }

  if (msg.type === "OPEN_FULL_TAB") {
    chrome.tabs.create({ url: chrome.runtime.getURL("sidepanel.html?full=1") }, () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === "NAVIGATE_YOUTUBE") {
    const targetUrl = msg.url;
    chrome.tabs.query({ windowType: "normal" }, (tabs) => {
      const list = tabs || [];
      const activeYt = list.find((t) => t.active && isYouTubeUrl(t.url));
      if (activeYt && activeYt.id) {
        chrome.tabs.update(activeYt.id, { url: targetUrl, active: true }, (tab) => {
          sendResponse({ ok: true, tabId: tab ? tab.id : activeYt.id });
        });
      } else {
        chrome.tabs.create({ url: targetUrl }, (tab) => {
          sendResponse({ ok: true, tabId: tab ? tab.id : null });
        });
      }
    });
    return true;
  }
});
