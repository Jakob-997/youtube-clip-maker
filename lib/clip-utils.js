/* Shared clip utilities, presets, formatting, and WhatsApp limit math */
(function (root) {
  "use strict";

  const PRESETS = {
    standard: 1_600_000,
    gameplay: 2_666_667,
  };

  const LIMITS = [
    { value: 64_000_000, label: "Video · 64 MB (slower connection)", shortLabel: "64 MB" },
    { value: 100_000_000, label: "Video · 100 MB (faster connection)", shortLabel: "100 MB" },
    { value: 2_000_000_000, label: "Document · 2 GB", shortLabel: "2 GB" },
  ];

  const AUDIO_BITRATE = 96_000;
  const MIN_VIDEO_BITRATE = 40_000;
  const MIN_CLIP_DURATION = 0.034;

  const numberFmt = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

  function sizeLabel(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
    if (bytes < 100_000) return `${Math.ceil(bytes / 1000)} KB`;
    return `${numberFmt.format(bytes / 1_000_000)} MB`;
  }

  function stamp(seconds) {
    const safe = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
    const ms = Math.round(safe * 1000);
    const mins = Math.floor(ms / 60_000);
    const secs = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
    const frac = String(ms % 1000).padStart(3, "0").replace(/0+$/, "");
    return `${mins}:${secs}${frac ? "." + frac : ""}`;
  }

  function parseTime(value) {
    if (typeof value !== "string") return NaN;
    const text = value.trim();
    if (!text) return NaN;
    if (/^\d+(?:\.\d{1,3})?$/.test(text)) return Number(text);
    const parts = text.split(":");
    if (parts.length < 2 || parts.length > 3) return NaN;
    if (!/^\d+(?:\.\d{1,3})?$/.test(parts[parts.length - 1])) return NaN;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!/^\d+$/.test(parts[i])) return NaN;
    }
    let total = 0;
    for (let i = 0; i < parts.length; i++) {
      total = total * 60 + Number(parts[i]);
    }
    return total;
  }

  function canonicalYouTubeUrl(raw) {
    if (!raw || typeof raw !== "string") return null;
    try {
      const url = new URL(raw.trim());
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
        return null;
      }
      const host = url.hostname.toLowerCase();
      const parts = url.pathname.split("/").filter(Boolean);
      let id = "";
      if (host === "youtu.be") {
        id = parts[0] || "";
      } else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(host)) {
        if (parts[0] === "watch") {
          id = url.searchParams.get("v") || "";
        } else if (parts.length >= 2 && ["shorts", "live", "embed"].includes(parts[0])) {
          id = parts[1];
        }
      }
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
      return {
        videoId: id,
        url: `https://www.youtube.com/watch?v=${id}`,
      };
    } catch {
      return null;
    }
  }

  function formatShareText({ title, url, start }) {
    const seconds = Math.max(0, Math.floor(start || 0));
    const lines = [
      title ? title.trim() : "",
      `Watch from ${stamp(seconds)}: ${url}&t=${seconds}s`,
      `Full video: ${url}`,
    ];
    return lines.filter(Boolean).join("\n");
  }

  function computeTargetDimensions(srcWidth, srcHeight, maxHeight) {
    const iw = Math.max(2, Math.floor(srcWidth || 1280));
    const ih = Math.max(2, Math.floor(srcHeight || 720));
    const maxWidth = 1280;
    const scale = Math.min(1, maxWidth / iw, maxHeight / ih);
    let width = Math.floor((iw * scale) / 2) * 2;
    let height = Math.floor((ih * scale) / 2) * 2;
    width = Math.max(2, width);
    height = Math.max(2, height);
    return { width, height };
  }

  function computeBitrateBudget({ duration, preset, limit, fit, overrideBudget }) {
    if (!Number.isFinite(duration) || duration < MIN_CLIP_DURATION) {
      throw new Error("Enter a valid start and end time within the source.");
    }
    const basePreset = PRESETS[preset] || PRESETS.standard;
    let budget = Number.isFinite(overrideBudget) ? overrideBudget : basePreset;
    if (fit && !Number.isFinite(overrideBudget)) {
      budget = Math.min(budget, Math.floor((limit * 0.95 * 8) / duration));
    }
    if (budget <= AUDIO_BITRATE + MIN_VIDEO_BITRATE) {
      throw new Error("The clip is too long to fit at usable quality. Choose Trim shorter.");
    }
    const maxHeight = fit && limit === 64_000_000 ? 480 : 720;
    return {
      budget,
      videoBitrate: Math.floor(budget - AUDIO_BITRATE),
      audioBitrate: AUDIO_BITRATE,
      maxHeight,
    };
  }

  function estimateClipSize({ duration, preset, limit, fit }) {
    const safeDuration = Math.max(0, duration || 0);
    const bytesPerSec = (PRESETS[preset] || PRESETS.standard) / 8;
    const raw = safeDuration * bytesPerSec;
    const effective = fit ? Math.min(raw, limit * 0.95) : raw;
    return { duration: safeDuration, raw, effective };
  }

  function sanitizeFilename(name) {
    const cleaned = String(name || "youtube-clip")
      .replace(/\.[^/.]+$/, "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    return `${cleaned || "clip"}-clip.mp4`;
  }

  root.ClipUtils = {
    PRESETS,
    LIMITS,
    AUDIO_BITRATE,
    MIN_VIDEO_BITRATE,
    MIN_CLIP_DURATION,
    sizeLabel,
    stamp,
    parseTime,
    canonicalYouTubeUrl,
    formatShareText,
    computeTargetDimensions,
    computeBitrateBudget,
    estimateClipSize,
    sanitizeFilename,
  };
})(typeof globalThis !== "undefined" ? globalThis : self);
