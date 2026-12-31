import { expect, test } from "vitest";
import { sessionSpeech, speechCapabilities } from "../shared/speech";

test("a live connection does not enable video links or vocabulary", () => {
  expect(sessionSpeech({ speech: "cloudflare", liveSpeech: true })).toEqual({
    ...speechCapabilities.cloudflare,
    live: true,
  });
  expect(sessionSpeech({ speech: "elevenlabs", liveSpeech: false })).toEqual({
    ...speechCapabilities.elevenlabs,
    live: false,
  });
});

test("older servers use the recording engine as the default", () => {
  expect(sessionSpeech({ speech: "cloudflare" }).live).toBe(false);
  expect(sessionSpeech({ speech: "elevenlabs" }).live).toBe(true);
  expect(sessionSpeech({})).toMatchObject({ live: false, videoLinks: false });
});
