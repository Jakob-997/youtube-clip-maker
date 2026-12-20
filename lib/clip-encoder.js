/* Browser-native WebCodecs + mp4-muxer MP4 clip encoder */
(function (root) {
  "use strict";

  const TARGET_FPS = 30;
  const MIN_FRAME_INTERVAL_US = Math.floor(1_000_000 / TARGET_FPS);
  const KEYFRAME_INTERVAL_FRAMES = TARGET_FPS * 2;

  const H264_CODECS = [
    "avc1.4d001f", // Main Profile, Level 3.1
    "avc1.42001f", // Baseline Profile, Level 3.1
    "avc1.64001f", // High Profile, Level 3.1
    "avc1.42E01E", // Constrained Baseline, Level 3.0
  ];

  async function pickVideoCodec(width, height, bitrate) {
    for (const codec of H264_CODECS) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate,
          framerate: TARGET_FPS,
          avc: { format: "avc" },
        });
        if (support && support.supported) {
          return codec;
        }
      } catch {
        // Try next profile
      }
    }
    throw new Error("H.264 hardware/software encoding is not supported in this Chrome profile.");
  }

  async function checkAudioSupport(sampleRate, numberOfChannels, bitrate) {
    try {
      const support = await AudioEncoder.isConfigSupported({
        codec: "mp4a.40.2",
        sampleRate,
        numberOfChannels,
        bitrate,
      });
      return Boolean(support && support.supported);
    } catch {
      return false;
    }
  }

  function seekVideo(video, targetTime, timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
      if (Math.abs(video.currentTime - targetTime) < 0.04 && video.readyState >= 2) {
        resolve();
        return;
      }
      let settled = false;
      const cleanup = () => {
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("error", onError);
        clearTimeout(timer);
      };
      const onSeeked = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("Could not seek to the selected start time."));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      }, timeoutMs);

      video.addEventListener("seeked", onSeeked);
      video.addEventListener("error", onError);
      video.currentTime = targetTime;
    });
  }

  function waitForTracks(stream, timeoutMs = 3000) {
    return new Promise((resolve) => {
      if (stream.getVideoTracks().length > 0) {
        resolve();
        return;
      }
      const onAdd = () => {
        if (stream.getVideoTracks().length > 0) {
          cleanup();
          resolve();
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, timeoutMs);
      const cleanup = () => {
        stream.removeEventListener("addtrack", onAdd);
        clearTimeout(timer);
      };
      stream.addEventListener("addtrack", onAdd);
    });
  }

  function createCanvas(width, height) {
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(width, height);
      return { canvas, ctx: canvas.getContext("2d") };
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return { canvas, ctx: canvas.getContext("2d") };
  }

  async function encodeSinglePass({
    video,
    start,
    end,
    preset,
    limit,
    fit,
    overrideBudget,
    onProgress,
    signal,
    muteDuringLocalCapture = false,
  }) {
    if (typeof VideoEncoder === "undefined" || typeof MediaStreamTrackProcessor === "undefined") {
      throw new Error("Chrome WebCodecs API is required to export MP4 clips.");
    }
    if (!root.Mp4Muxer) {
      throw new Error("MP4 muxer library failed to load.");
    }

    const duration = end - start;
    const durationUs = Math.round(duration * 1_000_000);
    const { budget, videoBitrate, audioBitrate, maxHeight } = root.ClipUtils.computeBitrateBudget({
      duration,
      preset,
      limit,
      fit,
      overrideBudget,
    });

    const { width, height } = root.ClipUtils.computeTargetDimensions(
      video.videoWidth,
      video.videoHeight,
      maxHeight
    );
    const videoCodec = await pickVideoCodec(width, height, videoBitrate);

    const prevPaused = video.paused;
    const prevRate = video.playbackRate;
    const prevMuted = video.muted;

    let videoReader = null;
    let audioReader = null;
    let videoEncoder = null;
    let audioEncoder = null;
    let stream = null;
    let stopRequested = false;
    let encoderError = null;

    const triggerStop = () => {
      if (stopRequested) return;
      stopRequested = true;
      try { if (videoReader) videoReader.cancel(); } catch {}
      try { if (audioReader) audioReader.cancel(); } catch {}
    };

    const onAbort = () => {
      triggerStop();
    };
    if (signal) {
      if (signal.aborted) throw new Error("Export cancelled.");
      signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      video.pause();
      video.playbackRate = 1;
      await seekVideo(video, start);

      if (muteDuringLocalCapture) {
        // Keep volume up so captureStream receives audio, or rely on element audio
        video.muted = false;
      }

      if (typeof video.captureStream !== "function") {
        throw new Error("This video element does not support captureStream().");
      }
      stream = video.captureStream();
      await video.play();
      await waitForTracks(stream, 2500);

      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) {
        throw new Error("Could not capture video frames from this player (it may be DRM-protected).");
      }
      const audioTrack = stream.getAudioTracks()[0] || null;

      // Determine audio parameters if an audio track exists
      let audioConfig = null;
      let firstAudioData = null;

      if (audioTrack && typeof AudioEncoder !== "undefined") {
        const audioProcessor = new MediaStreamTrackProcessor({ track: audioTrack });
        audioReader = audioProcessor.readable.getReader();
        // Wait briefly for the first audio frame so we know exact sampleRate & channels
        const firstRead = await Promise.race([
          audioReader.read(),
          new Promise((r) => setTimeout(() => r({ timeout: true }), 450)),
        ]);
        if (firstRead && !firstRead.timeout && !firstRead.done && firstRead.value) {
          firstAudioData = firstRead.value;
          const sr = firstAudioData.sampleRate || 48000;
          const ch = firstAudioData.numberOfChannels || 2;
          if (await checkAudioSupport(sr, ch, audioBitrate)) {
            audioConfig = {
              codec: "mp4a.40.2",
              sampleRate: sr,
              numberOfChannels: ch,
              bitrate: audioBitrate,
            };
          } else {
            firstAudioData.close();
            firstAudioData = null;
          }
        }
      }

      const muxerTarget = new root.Mp4Muxer.ArrayBufferTarget();
      const muxer = new root.Mp4Muxer.Muxer({
        target: muxerTarget,
        video: {
          codec: "avc",
          width,
          height,
        },
        audio: audioConfig
          ? {
              codec: "aac",
              numberOfChannels: audioConfig.numberOfChannels,
              sampleRate: audioConfig.sampleRate,
            }
          : undefined,
        fastStart: "in-memory",
        firstTimestampBehavior: "offset",
      });

      videoEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (err) => {
          encoderError = err;
          stopRequested = true;
        },
      });
      videoEncoder.configure({
        codec: videoCodec,
        width,
        height,
        bitrate: videoBitrate,
        framerate: TARGET_FPS,
        avc: { format: "avc" },
      });

      if (audioConfig) {
        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
          error: (err) => {
            encoderError = err;
            stopRequested = true;
          },
        });
        audioEncoder.configure(audioConfig);
      }

      const { canvas, ctx } = createCanvas(width, height);
      const videoProcessor = new MediaStreamTrackProcessor({ track: videoTrack });
      videoReader = videoProcessor.readable.getReader();

      let firstVideoTs = null;
      let lastEncodedTs = -MIN_FRAME_INTERVAL_US;
      let encodedFrames = 0;

      let firstAudioTs = null;

      // Monitor video playback end independently of frame cadence
      const onTimeUpdate = () => {
        if (video.currentTime >= end - 0.02 || video.ended) {
          triggerStop();
        }
      };
      video.addEventListener("timeupdate", onTimeUpdate);
      video.addEventListener("ended", onTimeUpdate);

      const processAudio = async () => {
        if (!audioReader || !audioEncoder) return;
        const handleData = (data) => {
          if (firstAudioTs === null) firstAudioTs = data.timestamp;
          const relUs = Math.max(0, data.timestamp - firstAudioTs);
          if (relUs > durationUs + 150_000) {
            data.close();
            return false;
          }
          if (audioEncoder.state === "configured") {
            audioEncoder.encode(data);
          }
          data.close();
          return true;
        };

        if (firstAudioData) {
          const keepGoing = handleData(firstAudioData);
          firstAudioData = null;
          if (!keepGoing) return;
        }

        while (!stopRequested) {
          const { value, done } = await audioReader.read();
          if (done || !value) break;
          if (!handleData(value)) break;
        }
      };

      const processVideo = async () => {
        while (!stopRequested) {
          const { value: frame, done } = await videoReader.read();
          if (done || !frame) break;

          if (firstVideoTs === null) firstVideoTs = frame.timestamp;
          const relUs = Math.max(0, frame.timestamp - firstVideoTs);

          if (relUs >= durationUs || video.currentTime >= end) {
            frame.close();
            triggerStop();
            break;
          }

          if (relUs - lastEncodedTs >= MIN_FRAME_INTERVAL_US - 4000) {
            ctx.drawImage(frame, 0, 0, width, height);
            const scaledFrame = new VideoFrame(canvas, { timestamp: relUs });
            if (videoEncoder.state === "configured") {
              // Backpressure guard
              if (videoEncoder.encodeQueueSize < 12) {
                videoEncoder.encode(scaledFrame, {
                  keyFrame: encodedFrames % KEYFRAME_INTERVAL_FRAMES === 0,
                });
                encodedFrames += 1;
                lastEncodedTs = relUs;
              }
            }
            scaledFrame.close();

            if (onProgress) {
              const elapsed = Math.min(duration, relUs / 1_000_000);
              onProgress({
                elapsed,
                total: duration,
                percent: Math.min(99, Math.round((elapsed / duration) * 100)),
              });
            }
          }
          frame.close();
        }
      };

      await Promise.all([
        processVideo(),
        processAudio().catch(() => {}),
      ]);

      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("ended", onTimeUpdate);
      video.pause();

      if (signal && signal.aborted) {
        throw new Error("Export cancelled.");
      }
      if (encoderError) {
        throw new Error(`Encoder error: ${encoderError.message || encoderError}`);
      }
      if (encodedFrames === 0) {
        throw new Error("No video frames were captured. Make sure the video is loaded and playable.");
      }

      if (onProgress) {
        onProgress({ elapsed: duration, total: duration, percent: 99, finalizing: true });
      }

      if (videoEncoder.state === "configured") await videoEncoder.flush();
      if (audioEncoder && audioEncoder.state === "configured") await audioEncoder.flush();

      muxer.finalize();
      const blob = new Blob([muxerTarget.buffer], { type: "video/mp4" });
      return { blob, budget, bytes: blob.size, width, height };
    } finally {
      if (signal) signal.removeEventListener("abort", onAbort);
      try { if (videoReader) await videoReader.cancel(); } catch {}
      try { if (audioReader) await audioReader.cancel(); } catch {}
      try { if (videoEncoder && videoEncoder.state !== "closed") videoEncoder.close(); } catch {}
      try { if (audioEncoder && audioEncoder.state !== "closed") audioEncoder.close(); } catch {}
      try {
        if (stream) {
          stream.getTracks().forEach((t) => t.stop());
        }
      } catch {}
      video.playbackRate = prevRate;
      video.muted = prevMuted;
      if (prevPaused) video.pause();
    }
  }

  async function encodeClip(options) {
    const { limit, fit, maxRetries = 1 } = options;
    let overrideBudget = undefined;
    const attempts = fit ? Math.max(1, maxRetries) : 1;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      const result = await encodeSinglePass({
        ...options,
        overrideBudget,
      });

      if (result.bytes <= limit) {
        return result;
      }

      if (fit && attempt < attempts) {
        overrideBudget = Math.floor(result.budget * (limit / result.bytes) * 0.92);
        if (overrideBudget <= root.ClipUtils.AUDIO_BITRATE + root.ClipUtils.MIN_VIDEO_BITRATE) {
          throw new Error("The clip is too long to fit at usable quality. Choose Trim shorter.");
        }
        continue;
      }

      throw new Error("The export exceeded the selected limit. Choose Fit to limit or Trim shorter.");
    }
  }

  root.ClipEncoder = {
    encodeClip,
  };
})(typeof globalThis !== "undefined" ? globalThis : self);
