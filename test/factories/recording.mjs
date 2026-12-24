export const wav = (name, n) => {
  const buffer = Buffer.alloc(32044);
  buffer.write("RIFF");
  buffer.write("WAVEfmt ", 8);
  buffer.write("data", 36);
  for (const [i, v] of [
    [4, 32036],
    [16, 16],
    [24, 16000],
    [28, 32000],
    [40, 32000],
  ])
    buffer.writeUInt32LE(v, i);
  for (const [i, v] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    buffer.writeUInt16LE(v, i);
  buffer[44] = n;
  return { name, buffer, mimeType: "audio/wav" };
};
