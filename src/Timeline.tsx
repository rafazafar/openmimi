import { useEffect, useMemo, useState } from "react";
import type { Summary } from "../shared/minutes";
import { lineOf } from "../shared/notes";
import { clock } from "../shared/transcript";
import type { Segment } from "../shared/meetings";
import { T } from "./prefs";

// Bound both compressed and decoded memory. Cancel large responses before reading the body.
const bars = 300;
async function peaks(src: string, signal: AbortSignal) {
  const response = await fetch(src, { signal });
  const bytes = Number(response.headers.get("content-length"));
  if (!response.ok || !bytes || bytes > 64 * 1024 * 1024) {
    await response.body?.cancel();
    return null;
  }
  const buffer = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await response.arrayBuffer());
  const samples = buffer.getChannelData(0);
  const levels = Array.from({ length: bars }, (_, i) => {
    const start = Math.floor((i * samples.length) / bars),
      end = Math.floor(((i + 1) * samples.length) / bars);
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j]! ** 2;
    return Math.sqrt(sum / Math.max(1, end - start));
  });
  const max = Math.max(...levels, 0.001);
  return levels.map((level) => Math.max(2, (26 * level) / max));
}

export function Timeline({
  src,
  time,
  total,
  summary,
  segments,
  seek,
}: {
  src: string | null;
  time: number;
  total: number;
  summary: Summary | null;
  segments: Segment[];
  seek: (t: number) => void;
}) {
  const [wave, setWave] = useState<number[] | null>(null);
  useEffect(() => {
    setWave(null);
    if (!src || !total || total > 1800) return;
    const abort = new AbortController();
    void peaks(src, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted) setWave(data);
      })
      .catch(() => {});
    return () => abort.abort();
  }, [src, total]);
  const markers = useMemo(() => {
    const at = new Map<number, string>();
    for (const section of summary?.sections ?? []) {
      if (!/decision|決定|合意/i.test(section.heading)) continue;
      for (const block of section.blocks) {
        const line = lineOf(segments, block.segment);
        if (line) at.set(line.start, block.text);
      }
    }
    return [...at];
  }, [segments, summary]);
  const shape = useMemo(() => {
    if (!total) return "";
    const levels = wave ?? speechActivity(segments, total);
    return levels.map((height, i) => `M${2 * i + 1} ${14 - height / 2}v${height}`).join("");
  }, [wave, segments, total]);
  return (
    <div
      className="timeline"
      data-kind={wave ? "waveform" : "speech"}
      style={{ "--done": (Math.min(time, total) / (total || 1)) * 100 + "%" } as React.CSSProperties}
    >
      {shape && (
        <svg viewBox="0 0 600 28" preserveAspectRatio="none" aria-hidden="true">
          <path d={shape} strokeWidth="1.4" strokeLinecap="round" />
          <path d={shape} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      )}
      <input
        type="range"
        aria-label={T("Position", "再生位置")}
        title={wave ? T("Audio waveform", "音声波形") : T("Speech activity", "発話の分布")}
        aria-valuetext={clock(time)}
        min={0}
        max={total || 1}
        step={0.1}
        value={Math.min(time, total || 1)}
        onChange={(e) => seek(Number(e.target.value))}
      />
      {total > 0 &&
        markers.map(([at, text]) => (
          <button
            type="button"
            key={at}
            style={{ left: Math.min(100, (at / total) * 100) + "%" }}
            title={clock(at) + " · " + text}
            aria-label={clock(at) + " · " + text}
            onClick={() => seek(at)}
          />
        ))}
    </div>
  );
}

// For large files and unsupported codecs, show transcript density, not simulated audio levels.
function speechActivity(segments: Segment[], duration: number) {
  if (!segments.length) return [];
  const counts = new Float32Array(bars);
  const step = duration / bars;
  for (const { start, end, text } of segments) {
    if (end <= start) continue;
    const rate = text.trim().length / (end - start);
    for (let i = Math.max(0, Math.floor(start / step)); i < bars && i * step < end; i++) {
      const overlap = Math.min(end, (i + 1) * step) - Math.max(start, i * step);
      counts[i] = counts[i]! + rate * overlap;
    }
  }
  const max = Math.max(1, ...counts);
  return Array.from(counts, (n) => Math.max(2, Math.round((25 * n) / max)));
}
