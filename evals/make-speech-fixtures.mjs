// Generate reproducible inputs for a smoke run on a Mac with the named voices and FFmpeg.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const out = resolve(process.argv[2] ?? "evals/reports/speech-fixtures");
const work = mkdtempSync(resolve(tmpdir(), "openmimi-speech-"));
const samples = [
  {
    id: "clean-en",
    language: "en",
    unit: "word",
    turns: [
      ["Samantha", "Priya will email the release notes on May thirteenth."],
      ["Daniel", "The rollback test still needs an owner."],
    ],
  },
  {
    id: "clean-ja",
    language: "ja",
    unit: "character",
    turns: [
      ["Kyoko", "点検は六月十二日です。"],
      ["Kyoko", "田中さんが鍵を受け取ります。"],
    ],
  },
  {
    id: "mixed",
    language: "ja+en",
    unit: "character",
    turns: [
      ["Kyoko", "次の会議は金曜日です。"],
      ["Daniel", "Please bring the new floor plan."],
    ],
  },
];
mkdirSync(out, { recursive: true });
try {
  const manifest = samples.map(({ id, language, unit, turns }) => {
    const files = turns.map(([voice, words], i) => {
      const input = resolve(work, i + ".aiff"),
        output = resolve(work, i + ".wav");
      execFileSync("/usr/bin/say", ["-v", voice, "-o", input, words]);
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-i",
        input,
        "-af",
        "apad=pad_dur=0.6",
        "-ac",
        "1",
        "-ar",
        "16000",
        output,
      ]);
      return output;
    });
    const list = resolve(work, "files.txt");
    writeFileSync(list, files.map((file) => "file '" + file.replaceAll("'", "'\\''") + "'").join("\n"));
    const wav = id + ".wav";
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-safe",
      "0",
      "-f",
      "concat",
      "-i",
      list,
      "-c",
      "copy",
      resolve(out, wav),
    ]);
    return { id, language, unit, wav, reference: turns.map(([, text]) => text).join(" ") };
  });
  writeFileSync(resolve(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(resolve(out, "manifest.json"));
} finally {
  rmSync(work, { recursive: true, force: true });
}
