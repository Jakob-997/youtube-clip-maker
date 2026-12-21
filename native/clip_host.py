"""Native Messaging host for YouTube Clip Maker (fast yt-dlp + FFmpeg clipping)."""

import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from pathlib import Path

# Duplicate real stdout exclusively for Native Messaging binary framing, then
# redirect OS fd 1 (stdout) to devnull so yt-dlp / FFmpeg can NEVER corrupt it.
_PROTO_OUT = os.fdopen(os.dup(1), "wb", buffering=0)
_PROTO_LOCK = threading.Lock()
_DEVNULL_FD = os.open(os.devnull, os.O_WRONLY)
os.dup2(_DEVNULL_FD, 1)
os.close(_DEVNULL_FD)
sys.stdout = open(os.devnull, "w", encoding="utf-8")

if sys.platform == "win32":
    import msvcrt
    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)

WINDOWS_HIDE = getattr(subprocess, "CREATE_NO_WINDOW", 0)
LOG_PATH = Path(__file__).with_name("host.log")
ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")

QUALITY_PRESETS = {
    "480p": {"width": 854, "height": 480, "bitrate": 900_000},
    "720p": {"width": 1280, "height": 720, "bitrate": 1_600_000},
    "1080p": {"width": 1920, "height": 1080, "bitrate": 3_200_000},
    "1440p": {"width": 2560, "height": 1440, "bitrate": 6_000_000},
    "4k": {"width": 3840, "height": 2160, "bitrate": 12_000_000},
}
AUDIO_BITRATE = 96_000

_active_proc = None
_active_proc_lock = threading.Lock()


def strip_ansi(text):
    return ANSI_RE.sub("", str(text or "")).strip()


def log(text):
    try:
        if LOG_PATH.exists() and LOG_PATH.stat().st_size > 262_144:
            LOG_PATH.unlink(missing_ok=True)
        with LOG_PATH.open("a", encoding="utf-8") as fh:
            fh.write(text + "\n")
    except OSError:
        pass


def start_disconnect_watchdog():
    """Terminate active FFmpeg subprocess immediately if browser disconnects (Cancel/tab close)."""
    def watch():
        try:
            while True:
                chunk = sys.stdin.buffer.read(1)
                if not chunk:
                    break
        except Exception:
            pass
        with _active_proc_lock:
            proc = _active_proc
        if proc and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=2)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        os._exit(0)

    threading.Thread(target=watch, daemon=True).start()


def find_ffmpeg():
    found = shutil.which("ffmpeg")
    if found:
        return found
    if sys.platform == "win32":
        local_app = os.environ.get("LOCALAPPDATA", "")
        if local_app:
            winget_root = Path(local_app) / "Microsoft" / "WinGet" / "Packages"
            if winget_root.is_dir():
                for exe in winget_root.glob("Gyan.FFmpeg*/*/bin/ffmpeg.exe"):
                    if exe.is_file():
                        return str(exe)
    elif sys.platform == "darwin":
        for candidate in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/opt/local/bin/ffmpeg"):
            if Path(candidate).is_file():
                return candidate
    else:
        for candidate in ("/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/snap/bin/ffmpeg"):
            if Path(candidate).is_file():
                return candidate
    return None


def read_message():
    raw_len = sys.stdin.buffer.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    if msg_len == 0 or msg_len > 10_000_000:
        return None
    data = sys.stdin.buffer.read(msg_len)
    if not data:
        return None
    return json.loads(data.decode("utf-8"))


def send_message(payload):
    encoded = json.dumps(payload).encode("utf-8")
    with _PROTO_LOCK:
        _PROTO_OUT.write(struct.pack("<I", len(encoded)))
        _PROTO_OUT.write(encoded)
        _PROTO_OUT.flush()


def sanitize_name(title, default="video"):
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", str(title or default))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:80]
    return cleaned or default


def get_downloads_dir():
    if sys.platform == "win32":
        try:
            import ctypes
            from ctypes import wintypes

            class GUID(ctypes.Structure):
                _fields_ = [
                    ("Data1", wintypes.DWORD),
                    ("Data2", wintypes.WORD),
                    ("Data3", wintypes.WORD),
                    ("Data4", wintypes.BYTE * 8),
                ]

            folder_id = GUID(
                0x374DE290, 0x123F, 0x4565,
                (wintypes.BYTE * 8)(0x91, 0x64, 0x39, 0xC4, 0x92, 0x5E, 0x46, 0x7B),
            )
            out_ptr = ctypes.c_wchar_p()
            hr = ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(folder_id), 0, None, ctypes.byref(out_ptr))
            if hr == 0 and out_ptr.value:
                path = Path(out_ptr.value)
                ctypes.windll.ole32.CoTaskMemFree(out_ptr)
                path.mkdir(parents=True, exist_ok=True)
                return path
        except Exception:
            pass
    elif sys.platform.startswith("linux"):
        try:
            user_dirs = Path.home() / ".config" / "user-dirs.dirs"
            if user_dirs.is_file():
                for line in user_dirs.read_text(encoding="utf-8", errors="ignore").splitlines():
                    m = re.match(r'^XDG_DOWNLOAD_DIR="(.+)"$', line.strip())
                    if m:
                        expanded = m.group(1).replace("$HOME", str(Path.home()))
                        path = Path(expanded)
                        path.mkdir(parents=True, exist_ok=True)
                        return path
        except Exception:
            pass
    downloads = Path.home() / "Downloads"
    downloads.mkdir(parents=True, exist_ok=True)
    return downloads


def reveal_in_file_manager(file_path):
    resolved = Path(file_path).resolve()
    if sys.platform == "win32":
        subprocess.Popen(f'explorer.exe /select,"{resolved}"')
    elif sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(resolved)])
    else:
        try:
            uri = resolved.as_uri()
            res = subprocess.run(
                [
                    "dbus-send", "--session", "--dest=org.freedesktop.FileManager1",
                    "--type=method_call", "/org/freedesktop/FileManager1",
                    "org.freedesktop.FileManager1.ShowItems",
                    f"array:string:{uri}", "string:",
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=3,
            )
            if res.returncode == 0:
                return
        except Exception:
            pass
        subprocess.Popen(
            ["xdg-open", str(resolved.parent)],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )


def unique_download_path(base_name, suffix="-clip"):
    downloads = get_downloads_dir()
    candidate = downloads / f"{base_name}{suffix}.mp4"
    idx = 2
    while candidate.exists():
        candidate = downloads / f"{base_name}{suffix} ({idx}).mp4"
        idx += 1
    return candidate


def make_ytdlp_progress_hook(pct_start, pct_end, label):
    last_sent = [0.0]

    def hook(d):
        now = time.monotonic()
        if now - last_sent[0] < 0.22:
            return
        if d.get("status") == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            if total > 0:
                ratio = max(0.0, min(1.0, downloaded / total))
                pct = int(pct_start + ratio * (pct_end - pct_start))
                last_sent[0] = now
                send_message({"type": "progress", "percent": pct, "stage": f"{label} {int(ratio * 100)}%"})

    return hook


def run_ffmpeg_with_progress(args, total_duration, pct_start=60, pct_end=97):
    global _active_proc
    last_sent = 0.0
    stderr_lines = []

    cmd = [args[0], "-progress", "pipe:2", *args[1:]]
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=WINDOWS_HIDE,
    )
    with _active_proc_lock:
        _active_proc = proc

    try:
        for line in proc.stderr:
            stripped = line.strip()
            if stripped.startswith("out_time_us=") and total_duration > 0:
                try:
                    us = int(stripped.split("=", 1)[1])
                    if us > 0:
                        now = time.monotonic()
                        if now - last_sent >= 0.2:
                            ratio = max(0.0, min(1.0, (us / 1_000_000) / total_duration))
                            pct = int(pct_start + ratio * (pct_end - pct_start))
                            last_sent = now
                            send_message({"type": "progress", "percent": pct, "stage": f"Encoding… {int(ratio * 100)}%"})
                except ValueError:
                    pass
            elif stripped and "=" not in stripped:
                stderr_lines.append(stripped)
        proc.wait()
    finally:
        with _active_proc_lock:
            _active_proc = None

    if proc.returncode != 0:
        detail = strip_ansi(stderr_lines[-1][:300]) if stderr_lines else "FFmpeg failed to encode the clip."
        raise RuntimeError(detail)


def tier_for_dim(dim):
    if not dim or dim <= 0:
        return None
    if dim < 600:
        return "480p"
    if dim < 900:
        return "720p"
    if dim < 1260:
        return "1080p"
    if dim < 1800:
        return "1440p"
    return "4k"


def apply_auth_and_runtime_opts(ydl_opts, tmp_dir, msg):
    """Attach ephemeral Netscape cookiefile (if provided) and Node.js JS runtime if installed."""
    cookies_txt = msg.get("cookiesTxt")
    if isinstance(cookies_txt, str) and cookies_txt.strip():
        cookie_path = tmp_dir / "cookies.txt"
        cookie_path.write_text(cookies_txt, encoding="utf-8")
        ydl_opts["cookiefile"] = str(cookie_path)
    if shutil.which("node"):
        ydl_opts["js_runtimes"] = {"node": {}}


def build_target_candidates(msg):
    """Build ordered list of (url, http_headers) candidates: page URL, direct <video> src, and captured HLS/DASH/MP4 streams."""
    candidates = []
    seen = set()

    def add(url, referer="", user_agent=""):
        u = str(url or "").strip()
        if not u or u in seen:
            return
        seen.add(u)
        headers = {}
        if referer:
            headers["Referer"] = str(referer)
        if user_agent:
            headers["User-Agent"] = str(user_agent)
        candidates.append((u, headers))

    page_url = str(msg.get("url") or "").strip()
    add(page_url)

    for stream in msg.get("capturedStreams") or []:
        if isinstance(stream, dict) and stream.get("url"):
            add(stream.get("url"), stream.get("referer") or page_url, stream.get("userAgent") or "")

    fallback_url = str(msg.get("fallbackUrl") or "").strip()
    if fallback_url:
        add(fallback_url, page_url)

    return candidates


def handle_probe(msg):
    try:
        import yt_dlp
    except ImportError as exc:
        raise RuntimeError("yt-dlp is not installed. Run the installer script to set it up.") from exc

    candidates = build_target_candidates(msg)
    if not candidates:
        raise RuntimeError("No URL provided.")

    info = None
    last_err = None
    matched_url = candidates[0][0]

    with tempfile.TemporaryDirectory(prefix="ytprobe-") as tmp:
        tmp_dir = Path(tmp)
        for target_url, headers in candidates:
            ydl_opts = {
                "quiet": True,
                "no_warnings": True,
                "no_color": True,
                "noplaylist": True,
                "socket_timeout": 15,
            }
            apply_auth_and_runtime_opts(ydl_opts, tmp_dir, msg)
            if headers:
                ydl_opts["http_headers"] = headers
            try:
                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    extracted = ydl.extract_info(target_url, download=False)
                if extracted:
                    info = extracted
                    matched_url = target_url
                    break
            except Exception as exc:
                last_err = exc

    if not info:
        if last_err:
            raise last_err
        raise RuntimeError("No downloadable video found at this URL.")

    if info.get("entries"):
        entries = [e for e in info["entries"] if e]
        if entries:
            info = entries[0]

    tier_order = ["480p", "720p", "1080p", "1440p", "4k"]
    found = set()
    fps60 = set()
    has_60 = False

    for f in info.get("formats") or []:
        if not isinstance(f, dict):
            continue
        if f.get("vcodec") == "none":
            continue
        w = f.get("width") or 0
        h = f.get("height") or 0
        short_side = min(w, h) if (w and h) else (h or w)
        tier = tier_for_dim(short_side)
        if not tier:
            continue
        found.add(tier)
        if (f.get("fps") or 0) >= 48:
            has_60 = True
            fps60.add(tier)

    qualities = [t for t in tier_order if t in found]
    duration = float(info.get("duration") or 0)
    send_message({
        "type": "done",
        "ok": True,
        "title": info.get("title") or "",
        "duration": duration if duration > 0 else 0,
        "qualities": qualities,
        "has60fps": has_60,
        "fps60Qualities": [t for t in tier_order if t in fps60],
        "extractor": info.get("extractor_key") or info.get("extractor") or "",
        "matchedUrl": matched_url,
    })


def format_selector(max_width, max_height, fps):
    fps_filter = "[fps<=60]" if fps >= 60 else "[fps<=30]"
    return (
        f"bv[width<={max_width}][height<={max_height}]{fps_filter}[ext=mp4]+ba[ext=m4a]/"
        f"bv[width<={max_height}][height<={max_width}]{fps_filter}[ext=mp4]+ba[ext=m4a]/"
        f"bv[width<={max_width}][height<={max_height}]{fps_filter}+ba/"
        f"bv[width<={max_height}][height<={max_width}]{fps_filter}+ba/"
        f"bv[height<={max_height}]+ba/bv[width<={max_height}]+ba/b[height<={max_height}]/b"
    )


def handle_clip(msg):
    try:
        import yt_dlp
        from yt_dlp.utils import download_range_func
    except ImportError as exc:
        raise RuntimeError("yt-dlp is not installed. Run the installer script to set it up.") from exc

    ffmpeg_exe = find_ffmpeg()
    if not ffmpeg_exe:
        raise RuntimeError("FFmpeg is not installed on PATH.")
    ffmpeg_dir = str(Path(ffmpeg_exe).parent)

    url = str(msg.get("url") or "").strip()
    fallback_url = str(msg.get("fallbackUrl") or "").strip()
    start = float(msg.get("start") or 0)
    end = float(msg.get("end") or 0)
    quality = str(msg.get("quality") or "1080p")
    fps = 60 if int(msg.get("fps") or 30) >= 60 else 30
    bitrate_scale = max(0.4, min(2.5, float(msg.get("bitrateScale") or 1.0)))
    fit_limit = msg.get("fitLimit")
    fit_limit = int(fit_limit) if fit_limit else None
    title = msg.get("title") or "video"

    duration = end - start
    if not url or duration < 0.1:
        raise RuntimeError("Invalid video URL or clip range.")

    preset = QUALITY_PRESETS.get(quality, QUALITY_PRESETS["1080p"])
    max_width = preset["width"]
    max_height = preset["height"]
    fps_mult = 1.35 if fps >= 60 else 1.0
    budget = int(preset["bitrate"] * fps_mult * bitrate_scale)

    if fit_limit:
        budget = min(budget, int(fit_limit * 0.94 * 8 / duration))
        if fit_limit <= 64_000_000:
            max_height = min(max_height, 480)
        if budget <= AUDIO_BITRATE + 40_000:
            raise RuntimeError("Clip is too long to fit at usable quality. Trim shorter.")

    send_message({"type": "progress", "percent": 12, "stage": "Downloading clip…"})

    with tempfile.TemporaryDirectory(prefix="ytclip-") as tmp:
        tmp_dir = Path(tmp)
        raw_template = str(tmp_dir / "section.%(ext)s")

        pad_start = max(0.0, start - 1.0)
        pad_end = end + 1.0
        trim_offset = start - pad_start
        used_range_download = True

        base_opts = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "no_color": True,
            "noplaylist": True,
            "ffmpeg_location": ffmpeg_dir,
            "format": format_selector(max_width, max_height, fps),
            "merge_output_format": "mp4",
            "outtmpl": raw_template,
            "progress_hooks": [make_ytdlp_progress_hook(12, 58, "Downloading…")],
            "socket_timeout": 20,
            "retries": 2,
        }
        apply_auth_and_runtime_opts(base_opts, tmp_dir, msg)

        def try_download(target_url, headers, with_ranges):
            opts = dict(base_opts)
            if headers:
                opts["http_headers"] = headers
            if with_ranges:
                opts["download_ranges"] = download_range_func(None, [(pad_start, pad_end)])
                opts["force_keyframes_at_cuts"] = False
            with yt_dlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info(target_url, download=True)

        info = None
        last_err = None
        candidates = build_target_candidates(msg)
        for target, headers in candidates:
            for with_ranges in (True, False):
                for leftover in tmp_dir.glob("section.*"):
                    leftover.unlink(missing_ok=True)
                try:
                    info = try_download(target, headers, with_ranges)
                    downloaded = [p for p in tmp_dir.iterdir() if p.is_file() and p.name.startswith("section.")]
                    if downloaded:
                        used_range_download = with_ranges
                        break
                except Exception as exc:
                    last_err = exc
            downloaded = [p for p in tmp_dir.iterdir() if p.is_file() and p.name.startswith("section.")]
            if downloaded:
                break

        if info and info.get("title") and title in ("video", "youtube-clip"):
            title = info["title"]
        if not used_range_download:
            trim_offset = start

        downloaded = [p for p in tmp_dir.iterdir() if p.is_file() and p.name.startswith("section.")]
        if not downloaded:
            if last_err:
                raise last_err
            raise RuntimeError("Could not download a video from this page.")
        source_file = downloaded[0]

        send_message({"type": "progress", "percent": 60, "stage": "Encoding MP4…"})

        out_temp = tmp_dir / "final.mp4"
        attempts = 2 if fit_limit else 1

        for attempt in range(attempts):
            video_bitrate = max(60_000, int(budget - AUDIO_BITRATE))
            vf = (
                f"scale=w='if(gt(ih,iw),min({max_height},iw),min({max_width},iw))':"
                f"h='if(gt(ih,iw),min({max_width},ih),min({max_height},ih))':"
                f"force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps={fps}"
            )
            cmd = [
                ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
                "-ss", f"{trim_offset:.3f}",
                "-i", str(source_file),
                "-t", f"{duration:.3f}",
                "-map", "0:v:0", "-map", "0:a:0?",
                "-sn", "-dn", "-map_metadata", "-1",
                "-vf", vf,
                "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
                "-b:v", str(video_bitrate), "-maxrate", str(int(video_bitrate * 1.25)),
                "-bufsize", str(int(video_bitrate * 2)),
                "-c:a", "aac", "-b:a", str(AUDIO_BITRATE),
                "-movflags", "+faststart",
                str(out_temp),
            ]
            run_ffmpeg_with_progress(cmd, duration, pct_start=60, pct_end=97)
            size = out_temp.stat().st_size
            if not fit_limit or size <= fit_limit or attempt == attempts - 1:
                break
            budget = int(budget * (fit_limit / size) * 0.90)

        dest = unique_download_path(sanitize_name(title))
        shutil.move(str(out_temp), str(dest))
        send_message({
            "type": "done",
            "ok": True,
            "name": dest.name,
            "path": str(dest),
            "bytes": dest.stat().st_size,
        })


def handle_full_video(msg):
    try:
        import yt_dlp
    except ImportError as exc:
        raise RuntimeError("yt-dlp is not installed. Run the installer script to set it up.") from exc

    ffmpeg_exe = find_ffmpeg()
    ffmpeg_dir = str(Path(ffmpeg_exe).parent) if ffmpeg_exe else None

    url = str(msg.get("url") or "").strip()
    fallback_url = str(msg.get("fallbackUrl") or "").strip()
    quality = str(msg.get("quality") or "1080p")
    fps = 60 if int(msg.get("fps") or 30) >= 60 else 30
    title = msg.get("title") or "video"
    if not url:
        raise RuntimeError("Invalid video URL.")

    preset = QUALITY_PRESETS.get(quality, QUALITY_PRESETS["1080p"])
    max_width = preset["width"]
    max_height = preset["height"]

    send_message({"type": "progress", "percent": 10, "stage": f"Downloading {quality}…"})

    with tempfile.TemporaryDirectory(prefix="ytfull-") as tmp:
        tmp_dir = Path(tmp)
        raw_template = str(tmp_dir / "video.%(ext)s")
        ydl_opts = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "no_color": True,
            "noplaylist": True,
            "format": format_selector(max_width, max_height, fps),
            "merge_output_format": "mp4",
            "outtmpl": raw_template,
            "progress_hooks": [make_ytdlp_progress_hook(10, 92, f"Downloading {quality}…")],
            "socket_timeout": 20,
            "retries": 2,
        }
        if ffmpeg_dir:
            ydl_opts["ffmpeg_location"] = ffmpeg_dir
        apply_auth_and_runtime_opts(ydl_opts, tmp_dir, msg)

        info = None
        last_err = None
        candidates = build_target_candidates(msg)
        for target, headers in candidates:
            for leftover in tmp_dir.glob("video.*"):
                leftover.unlink(missing_ok=True)
            opts = dict(ydl_opts)
            if headers:
                opts["http_headers"] = headers
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(target, download=True)
                downloaded = [p for p in tmp_dir.iterdir() if p.is_file() and p.name.startswith("video.")]
                if downloaded:
                    break
            except Exception as exc:
                last_err = exc

        if info and info.get("title") and title in ("video", "youtube-video"):
            title = info["title"]

        downloaded = [p for p in tmp_dir.iterdir() if p.is_file() and p.name.startswith("video.")]
        if not downloaded:
            if last_err:
                raise last_err
            raise RuntimeError("Could not download a video from this page.")

        send_message({"type": "progress", "percent": 95, "stage": "Saving MP4…"})
        dest = unique_download_path(sanitize_name(title), suffix="")
        shutil.move(str(downloaded[0]), str(dest))
        send_message({
            "type": "done",
            "ok": True,
            "name": dest.name,
            "path": str(dest),
            "bytes": dest.stat().st_size,
        })


def main():
    msg = read_message()
    if not msg:
        return
    action = msg.get("action")
    if action in ("clip", "full"):
        start_disconnect_watchdog()
    try:
        if action == "ping":
            has_ytdlp = False
            try:
                import yt_dlp  # noqa: F401
                has_ytdlp = True
            except ImportError:
                pass
            send_message({
                "ok": True,
                "version": "1.4.1",
                "ffmpeg": bool(find_ffmpeg()),
                "yt_dlp": has_ytdlp,
            })
        elif action == "reveal":
            path = str(msg.get("path") or "")
            if path and Path(path).exists():
                reveal_in_file_manager(path)
                send_message({"ok": True})
            else:
                send_message({"ok": False, "error": "File not found."})
        elif action == "probe":
            handle_probe(msg)
        elif action == "clip":
            handle_clip(msg)
        elif action == "full":
            handle_full_video(msg)
        else:
            send_message({"ok": False, "error": f"Unknown action: {action}"})
    except Exception as exc:
        log(traceback.format_exc())
        send_message({"type": "done", "ok": False, "error": strip_ansi(str(exc))})


if __name__ == "__main__":
    main()
