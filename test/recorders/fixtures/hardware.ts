// Synthetic inputs derived from the documented layouts. No captured recordings or device keys.
export const mp3 = new Uint8Array(144);
mp3.set([255, 243, 72, 196]); // MPEG-2 Layer III, 32 kbps, 16 kHz mono
export const opus = Uint8Array.of(248, 255, 254); // 20 ms Opus silence
export const okfFile = `---
session_id: daily-1
title: 朝会
started_at: 2025-01-10T09:30:00+09:00
language: ja
---
## Summary
See [[Plan]]
## Decisions
- Ship
## Action Items
- [x] QA
## Transcript
[00:00:01 - 00:00:02] **Alice:** おはよう
[00:03] Bob: Hi`;
export function usbFrame(command: number, tag: number, data: Uint8Array) {
  const bytes = new Uint8Array(12 + data.length);
  bytes.set([18, 52, 0, command, 0, 0, 0, tag, 0, 0, 0, data.length]);
  new DataView(bytes.buffer).setUint32(8, data.length);
  bytes.set(data, 12);
  return bytes;
}
export const catalogFrame = usbFrame(
  4,
  1,
  Uint8Array.of(
    255,
    255,
    0,
    0,
    0,
    1,
    5,
    0,
    0,
    5,
    ...new TextEncoder().encode("A.hda"),
    0,
    0,
    0,
    144,
    ...new Uint8Array(22),
  ),
);
