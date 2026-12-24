/** Languages minutes and translations can be written in: the name for the AI, then the name people pick from. */
export const WRITTEN = {
  en: ["English", "English"],
  ja: ["Japanese", "日本語"],
  zh: ["Simplified Chinese", "简体中文"],
  "zh-TW": ["Traditional Chinese", "繁體中文"],
  ko: ["Korean", "한국어"],
  es: ["Spanish", "Español"],
  fr: ["French", "Français"],
  de: ["German", "Deutsch"],
  it: ["Italian", "Italiano"],
  pt: ["Portuguese", "Português"],
  nl: ["Dutch", "Nederlands"],
  ru: ["Russian", "Русский"],
  vi: ["Vietnamese", "Tiếng Việt"],
  th: ["Thai", "ไทย"],
  id: ["Indonesian", "Bahasa Indonesia"],
  hi: ["Hindi", "हिन्दी"],
  ar: ["Arabic", "العربية"],
  tr: ["Turkish", "Türkçe"],
} as const satisfies Record<string, readonly [string, string]>;
export type Written = keyof typeof WRITTEN;
export const isWritten = (v: unknown): v is Written => typeof v === "string" && Object.hasOwn(WRITTEN, v);
