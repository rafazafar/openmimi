import { test, expect } from "vitest";
import { mainLanguage } from "../worker/meetingLanguages";

test("automatic pairing follows language codes and skips unsupported or unclear speech", () => {
  expect(mainLanguage("auto", "jpn", "")).toBe("ja");
  expect(mainLanguage("auto", "en-US", "")).toBe("en");
  expect(mainLanguage("auto", "fr", "The team")).toBeNull();
  expect(mainLanguage("auto", undefined, "Bonjour tout le monde")).toBeNull();
  expect(mainLanguage("auto", undefined, "本日の議題を確認します。")).toBe("ja");
  expect(mainLanguage("auto", undefined, "We will start now.")).toBe("en");
  expect(mainLanguage("ja+en", "jpn", "We will ship today.")).toBe("en");
  expect(mainLanguage("ja+en", undefined, "The API の変更について説明します。")).toBe("ja");
  expect(mainLanguage("ja+en", undefined, "…")).toBeNull();
});
