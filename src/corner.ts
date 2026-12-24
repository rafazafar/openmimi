// Puts the camera in a round window in the corner of the shared screen. It works on the frames themselves in a worker,
// because a page in the background, which is where this one is during a recording, may hardly draw at all.
type Processor = new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
type Generator = new (o: { kind: "video" }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };
const tools = globalThis as unknown as {
  MediaStreamTrackProcessor?: Processor;
  MediaStreamTrackGenerator?: Generator;
};
/** Chrome and Edge can. */
export const canCombine = Boolean(
  tools.MediaStreamTrackProcessor &&
  tools.MediaStreamTrackGenerator &&
  typeof OffscreenCanvas !== "undefined",
);

const WORKER = `onmessage = ({ data: { screen, camera, out } }) => {
  const writer = out.getWriter(), now = {}; let canvas, g, last = 0, busy = false, over = false;
  const draw = async () => {
    const t = performance.now(), s = now.screen, c = now.camera;
    if (!s || busy || over || t - last < 60) return;
    busy = true; last = t;
    if (!canvas) { canvas = new OffscreenCanvas(s.displayWidth & ~1, s.displayHeight & ~1); g = canvas.getContext("2d"); }
    const W = canvas.width, H = canvas.height, fit = Math.min(W / s.displayWidth, H / s.displayHeight), w = s.displayWidth * fit, h = s.displayHeight * fit;
    g.fillStyle = "#0b0d10"; g.fillRect(0, 0, W, H); g.drawImage(s, (W - w) / 2, (H - h) / 2, w, h);
    if (c) {
      const d = Math.min(W, H) * 0.24, x = W - d * 1.15, y = H - d * 1.15, side = Math.min(c.displayWidth, c.displayHeight);
      g.save(); g.beginPath(); g.arc(x + d / 2, y + d / 2, d / 2, 0, 7); g.clip();
      g.drawImage(c, (c.displayWidth - side) / 2, (c.displayHeight - side) / 2, side, side, x, y, d, d); g.restore();
      g.lineWidth = Math.max(2, d / 60); g.strokeStyle = "#fff"; g.beginPath(); g.arc(x + d / 2, y + d / 2, d / 2, 0, 7); g.stroke();
    }
    try { await writer.write(new VideoFrame(canvas, { timestamp: Math.round(t * 1000) })); } catch { over = true; } finally { busy = false; }
  };
  const read = async (key, stream) => {
    const reader = stream.getReader();
    for (;;) { const { done, value } = await reader.read(); now[key]?.close(); now[key] = value; if (done) break; void draw(); }
    if (key === "screen") { over = true; writer.close().catch(() => {}); now.camera?.close(); now.camera = undefined; }
  };
  read("screen", screen); read("camera", camera);
};`;
export function corner(screen: MediaStreamTrack, camera: MediaStreamTrack): MediaStreamTrack {
  const url = URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" })),
    worker = new Worker(url),
    P = tools.MediaStreamTrackProcessor!,
    out = new tools.MediaStreamTrackGenerator!({ kind: "video" });
  const from = [new P({ track: screen }).readable, new P({ track: camera }).readable] as const;
  worker.postMessage({ screen: from[0], camera: from[1], out: out.writable }, [
    from[0],
    from[1],
    out.writable,
  ] as unknown as Transferable[]);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  // Stopping the finished picture stops the work behind it.
  const stop = out.stop.bind(out);
  out.stop = () => {
    stop();
    worker.terminate();
  };
  return out;
}
