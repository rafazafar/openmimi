import { check } from "../../shared/recorders/normalize";
import type { OpusDecoderPort } from "../../shared/recorders/ports";

// WebCodecs may return Opus at 48 kHz even when configured for 16 kHz.
// Low-pass before decimating, carrying the filter history between packets.
const taps = Float64Array.from({ length: 31 }, (_, i) => {
  const x = i - 15;
  return (
    (x ? Math.sin((Math.PI * x) / 3) / (Math.PI * x) : 1 / 3) * (0.5 - 0.5 * Math.cos((Math.PI * i) / 15))
  );
});
export function browserOpus(): OpusDecoderPort {
  let codec: AudioDecoder | undefined,
    frame: AudioData | undefined,
    timestamp = 0;
  const history = new Int16Array(taps.length - 1);
  function take() {
    const data = frame;
    frame = undefined;
    return data;
  }
  function read(data: AudioData, samples: number) {
    check(data.numberOfChannels === 1);
    const native = data.sampleRate === 16000;
    check((native || data.sampleRate === 48000) && data.numberOfFrames === samples * (native ? 1 : 3));
    const buffer = new Int16Array(data.numberOfFrames + (native ? 0 : history.length));
    if (!native) buffer.set(history);
    data.copyTo(native ? buffer : buffer.subarray(history.length), { planeIndex: 0, format: "s16" });
    if (native) return buffer;
    history.set(buffer.subarray(-history.length));
    const pcm = new Int16Array(samples);
    for (let i = 0; i < samples; i++) {
      let sum = 0;
      for (let j = 0; j < taps.length; j++) sum += taps[j]! * buffer[i * 3 + j]!;
      pcm[i] = Math.max(-32768, Math.min(32767, Math.round(sum)));
    }
    return pcm;
  }
  return {
    async decode(packet, samples) {
      if (!codec) {
        check(typeof AudioDecoder !== "undefined", "WebCodecs Opus unavailable.");
        codec = new AudioDecoder({
          output(data) {
            frame?.close();
            frame = data;
          },
          error() {
            take()?.close();
          },
        });
      }
      if (codec.state === "unconfigured")
        codec.configure({ codec: "opus", numberOfChannels: 1, sampleRate: 16000 });
      codec.decode(new EncodedAudioChunk({ type: "key", timestamp, data: packet.slice() }));
      timestamp += (samples * 1000000) / 16000;
      await codec.flush();
      const data = take();
      check(data, "Missing Opus output.");
      try {
        return read(data, samples);
      } finally {
        data.close();
      }
    },
    reset() {
      if (codec && codec.state !== "closed") codec.reset();
      timestamp = 0;
      history.fill(0);
      take()?.close();
    },
    close() {
      if (codec && codec.state !== "closed") codec.close();
      take()?.close();
    },
  };
}
