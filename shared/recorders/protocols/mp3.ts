/** MPEG Layer III. The caller decides whether to accept an incomplete final frame. */
export function mp3Header(header: Uint8Array) {
  if (header.length < 4 || header[0] !== 255 || (header[1]! & 0xe6) !== 0xe2) return;
  const version = (header[1]! >> 3) & 3,
    index = header[2]! >> 4,
    rate = (header[2]! >> 2) & 3,
    mono = header[3]! >> 6 === 3;
  if (version === 1 || index === 0 || index === 15 || rate === 3) return;
  const sampleRate = [44100, 48000, 32000][rate]! / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const bitrate = (
    version === 3
      ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
      : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
  )[index]!;
  const size =
    Math.floor(((version === 3 ? 144000 : 72000) * bitrate) / sampleRate) + ((header[2]! >> 1) & 1);
  return { size, sampleRate, mono, samples: version === 3 ? 1152 : 576 };
}
