// Frame-by-frame H.264 encoding with WebCodecs. Every frame is drawn, then encoded, however long that
// takes, so the file has the exact size, length and motion that was asked for. Recording the canvas
// live (the fallback in app.js) can promise none of those.
import { muxMp4 } from './mp4.js';

// Smallest H.264 level that holds the picture, so ordinary sizes play on ordinary devices.
export function h264Level(width, height) {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  return blocks <= 3600 ? '1f' : blocks <= 8192 ? '28' : blocks <= 22080 ? '32' : '33';
}

// Grain and scanlines are close to the worst case for a video encoder, hence the generous rate.
export const videoBitrate = (width, height, fps) => Math.round(Math.min(60e6, Math.max(6e6, width * height * fps * 0.3)));

// The first configuration this browser says it can encode, or null.
export async function pickVideoConfig(width, height, fps) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const level = h264Level(width, height);
  for (const profile of ['6400', '4d00', '42e0']) {
    const config = { codec: `avc1.${profile}${level}`, width, height, framerate: fps, bitrate: videoBitrate(width, height, fps), avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return config; } catch { /* try the next profile */ }
  }
  return null;
}

// draw(i) must paint frame i onto canvas synchronously. progress(done) runs between frames.
export async function encodeVideo({ canvas, frames, config, draw, progress }) {
  const fps = config.framerate, samples = [];
  let avcC = null, failure = null, last = -1;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      if (chunk.timestamp <= last) { failure = new Error('The encoder reordered frames'); return; }
      last = chunk.timestamp;
      const d = meta && meta.decoderConfig && meta.decoderConfig.description;
      if (d && !avcC) avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
    },
    error(e) { failure = e; },
  });
  try {
    encoder.configure(config);
    for (let i = 0; i < frames; i++) {
      draw(i);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps), alpha: 'discard' });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      // Yield so the page can repaint its progress, and wait whenever the encoder falls behind.
      do { await new Promise(r => setTimeout(r, 0)); } while (!failure && encoder.encodeQueueSize > 4);
      if (failure) throw failure;
      progress(i + 1);
    }
    await encoder.flush();
    if (failure) throw failure;
    if (samples.length !== frames) throw new Error(`Encoded ${samples.length} of ${frames} frames`);
  } finally { if (encoder.state !== 'closed') encoder.close(); }
  return muxMp4({ width: config.width, height: config.height, fps, avcC, samples });
}
