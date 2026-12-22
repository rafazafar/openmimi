import type { Language } from "../shared/types";
import { api } from "./api";
import { message, T } from "./prefs";

/** The words of a recording while it is being made. The finished recording is still transcribed in full afterwards. */
export type Live = { lines: { at: number; text: string }[]; /** What is being said right now. May still change. */ partial: string; state: "connecting" | "on" | "paused" | "failed"; problem: string };
export type Listener = { read(): Live; subscribe(f: () => void): () => void; pause(): void; resume(): void; stop(): void };

// Runs next to the sound, away from the page: mixes to one channel, slows down to 16,000 samples a second and hands over a quarter of a second at a time.
const WORKLET = `registerProcessor("openmimi-pcm", class extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.sum = 0; this.count = 0; this.next = this.step; this.seen = 0; this.out = new Int16Array(4000); this.at = 0; }
  process(inputs) {
    const channels = inputs[0], n = channels[0]?.length ?? 128;
    for (let i = 0; i < n; i++) {
      let v = 0; for (const c of channels) v += c[i] / channels.length;
      this.sum += v; this.count++; this.seen++;
      if (this.seen >= this.next) {
        this.out[this.at++] = Math.max(-1, Math.min(1, this.sum / this.count)) * 32767; this.sum = 0; this.count = 0; this.next += this.step;
        if (this.at === this.out.length) { this.port.postMessage(this.out.buffer, [this.out.buffer]); this.out = new Int16Array(4000); this.at = 0; }
      }
    }
    return true;
  }
});`;
const base64 = (b: ArrayBuffer) => { let s = ""; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s); };
/** A minute of sound, kept while the connection is being made again. */
const WAITING = 240;

export async function listen(context: AudioContext, sound: AudioNode, language: Language, seconds: () => number): Promise<Listener> {
  const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
  try { await context.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
  const node = new AudioWorkletNode(context, "openmimi-pcm", { numberOfOutputs: 0 });
  let now: Live = { lines: [], partial: "", state: "connecting", problem: "" }, socket: WebSocket | null = null, queue: string[] = [], tries = 0, timer = 0, wanted = true, over = false, reported = "", began: number | null = null;
  const heard = new Set<() => void>(), set = (x: Partial<Live>) => { now = { ...now, ...x }; heard.forEach((f) => f()); };
  const packet = (audio: string, commit = false) => JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: audio, commit, sample_rate: 16000 });
  node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
    if (!wanted || over) return;
    const p = packet(base64(e.data));
    if (socket?.readyState === WebSocket.OPEN && !queue.length) socket.send(p); else { queue.push(p); if (queue.length > WAITING) queue.shift(); }
  };
  const keep = (said: string) => { const text = said.trim(), at = began ?? seconds(); began = null; set({ partial: "", lines: text ? [...now.lines, { at, text }] : now.lines }); };
  const failed = (why: string) => { clearTimeout(timer); set({ state: "failed", partial: "", problem: why }); };
  const again = (why: string) => { if (!wanted || over) return; if (++tries > 5) return failed(why); set({ state: "connecting" }); timer = window.setTimeout(() => void connect(), 1000 * 2 ** (tries - 1)); };
  const connect = async () => {
    let address: string;
    try { address = await api.live(language); } catch (e) { return again(message(e)); }
    if (!wanted || over) return;
    const ws = new WebSocket(address); socket = ws; reported = "";
    ws.onopen = () => { for (const p of queue) ws.send(p); queue = []; set({ state: "on", problem: "" }); };
    ws.onmessage = (e: MessageEvent<string>) => {
      const m = JSON.parse(e.data) as { message_type: string; text?: string; error?: string };
      if (m.message_type === "partial_transcript") { tries = 0; if (m.text) began ??= seconds(); set({ partial: m.text ?? "" }); }
      else if (m.message_type === "committed_transcript") { tries = 0; keep(m.text ?? ""); }
      else if (m.error) reported = m.error;
    };
    ws.onclose = () => { if (socket !== ws) return; socket = null; keep(now.partial); again(reported || T("The connection was lost.", "接続が切れました。")); };
  };
  sound.connect(node);
  void connect();
  const hangUp = () => { clearTimeout(timer); queue = []; const ws = socket; socket = null; keep(now.partial); ws?.close(); };
  return {
    read: () => now, subscribe: (f) => { heard.add(f); return () => heard.delete(f); },
    // The service hangs up after 15 quiet seconds, so a pause ends the call and resuming starts another.
    pause: () => { wanted = false; hangUp(); if (now.state !== "failed") set({ state: "paused" }); },
    resume: () => { wanted = true; if (now.state === "failed") return; tries = 0; set({ state: "connecting" }); void connect(); },
    stop: () => { over = true; hangUp(); node.port.onmessage = null; try { sound.disconnect(node); } catch { /* the recording has ended and taken it along */ } },
  };
}
