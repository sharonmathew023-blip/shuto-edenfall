import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

const CANDIDATES = [
  { codec: 'avc1.640034', muxer: 'avc', label: 'H.264 High L5.2' },
  { codec: 'avc1.640033', muxer: 'avc', label: 'H.264 High L5.1' },
  { codec: 'avc1.4d4034', muxer: 'avc', label: 'H.264 Main L5.2' },
  { codec: 'vp09.00.50.08', muxer: 'vp9', label: 'VP9' },
  { codec: 'av01.0.12M.08', muxer: 'av1', label: 'AV1' },
];

export async function pickCodec(width, height, fps, bitrate, preferred) {
  if (typeof VideoEncoder === 'undefined') return null;
  const list = preferred ? [...CANDIDATES.filter(c => c.muxer === preferred), ...CANDIDATES.filter(c => c.muxer !== preferred)] : CANDIDATES;
  for (const c of list) {
    const config = { codec: c.codec, width, height, bitrate, framerate: fps, latencyMode: 'quality', bitrateMode: 'variable' };
    try {
      const res = await VideoEncoder.isConfigSupported(config);
      if (res && res.supported) return { ...c, config: res.config || config };
    } catch (e) { /* try next */ }
  }
  return null;
}

/**
 * Deterministic frame-by-frame export. renderFrame(i) must synchronously render film frame i.
 * Returns an MP4 Blob (H.264 where available, otherwise VP9/AV1 in MP4).
 */
export async function exportFilm({ renderFrame, width = 3840, height = 2160, fps = 60, frames = 1560, bitrate = 48_000_000, onProgress, signal, preferredCodec }) {
  const pick = await pickCodec(width, height, fps, bitrate, preferredCodec);
  if (!pick) throw new Error('This browser has no usable WebCodecs video encoder. Use a current desktop Chrome or Edge.');
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, video: { codec: pick.muxer, width, height, frameRate: fps }, fastStart: 'in-memory' });
  let encError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => { try { muxer.addVideoChunk(chunk, meta); } catch (e) { encError = e; } },
    error: (e) => { encError = e; },
  });
  encoder.configure(pick.config);
  const keyEvery = Math.max(1, Math.round(fps * 1.0));
  for (let i = 0; i < frames; i++) {
    if (signal && signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    if (encError) throw encError;
    await renderFrame(i);
    if (encError) throw encError;
    const timestamp = Math.round(i * 1e6 / fps), duration = Math.round((i + 1) * 1e6 / fps) - timestamp;
    const vf = new VideoFrame(renderFrame.canvas, { timestamp, duration });
    encoder.encode(vf, { keyFrame: i % keyEvery === 0 });
    vf.close();
    // backpressure + yield to the UI
    let guard = 0;
    while (encoder.encodeQueueSize > 5 && guard++ < 2000) await new Promise(r => setTimeout(r, 3));
    if (i % 3 === 0) await new Promise(r => setTimeout(r, 0));
    if (onProgress) onProgress((i + 1) / frames, i + 1, frames);
  }
  await encoder.flush();
  if (encError) throw encError;
  encoder.close();
  muxer.finalize();
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), codec: pick.label, codecId: pick.codec };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
