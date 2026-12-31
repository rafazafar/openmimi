import { useState } from "react";
import { Icon as Solar } from "@iconify/react/offline";
import globe from "@iconify-icons/solar/global-linear";
import arrow from "@iconify-icons/solar/alt-arrow-down-linear";
import type { Language } from "../../shared/meetings";
import { languageChoices } from "../languageChoices";
import { spokenName, T } from "../prefs";
import { useApp } from "../store";
import { Dialog, Menu, Select } from "../ui";

export function SpokenPicker({
  language,
  choose,
}: {
  language: Language;
  choose: (value: Language) => void;
}) {
  const label = T("Transcription language", "文字起こし言語");
  const value =
    language === "auto"
      ? T("Auto-detect", "自動判定")
      : language === "ja+en"
        ? T("JA + EN", "日本語 + 英語")
        : spokenName(language);
  return (
    <Menu
      label={label}
      items={[
        { head: label },
        ...languageChoices().map(([key, text]) => ({
          label: text,
          on: language === key,
          run: () => choose(key),
        })),
        null,
        { label: T("Re-transcribe", "再度文字起こし"), icon: "redo", run: () => choose(language) },
      ]}
    >
      <button type="button" className="spoken-picker" title={label} aria-description={spokenName(language)}>
        <Solar icon={globe} width={17} />
        <span className="sr">{label}, </span>
        <span className="spoken-full">{value}</span>
        <span className="spoken-short">
          {language === "auto" ? T("Auto", "自動") : language.toUpperCase()}
        </span>
        <Solar icon={arrow} width={14} />
      </button>
    </Menu>
  );
}

export function AgainDialog({
  language,
  hasText,
  namedSpeakers,
  onRun,
}: {
  language: Language;
  hasText: boolean;
  namedSpeakers: number;
  onRun: (l: Language) => void;
}) {
  const { show } = useApp(),
    [choice, setChoice] = useState(language);
  return (
    <Dialog
      title={T("Re-transcribe", "再度文字起こし")}
      onClose={() => show(null)}
      onSubmit={() => {
        show(null);
        onRun(choice);
      }}
      submit={{ label: T("Transcribe", "文字起こしを開始") }}
    >
      <label className="field transcript-language">
        <span>{T("Spoken language", "話されている言語")}</span>
        <Select value={choice} options={languageChoices()} onChange={setChoice} />
      </label>
      {namedSpeakers > 0 && (
        <p className="problem">
          {T(
            `This meeting has ${namedSpeakers} renamed ${namedSpeakers === 1 ? "speaker" : "speakers"}. Re-transcribing clears speaker links, so they will need to be linked again.`,
            `この記録には名前を付けた話者が${namedSpeakers}人います。再度文字起こしすると話者の紐づけが消えるため、やり直す必要があります。`,
          )}
        </p>
      )}
      {hasText && (
        <p className="hint">
          {T(
            "This replaces the transcript, all saved summary languages and all translations. Highlights stay where the same words are found again.",
            "修正した内容を含む現在の文字起こし、全言語の議事録、翻訳を置き換えます。ハイライトは、同じ言葉が見つかった箇所にのみ残ります。",
          )}
        </p>
      )}
    </Dialog>
  );
}
