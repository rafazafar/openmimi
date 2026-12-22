// Runs next to the sound, away from the page: mixes to one channel, slows down to 16,000 samples a second and hands over a quarter of a second at a time.
export const WORKLET = `registerProcessor("openmimi-pcm", class extends AudioWorkletProcessor {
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
