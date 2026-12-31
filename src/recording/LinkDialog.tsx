import { meetLink } from "../../shared/runner";
import { sendRecorder, useMeetStatus } from "../Runners";
import { sessionSpeech } from "../../shared/speech";
import { useState } from "react";
import { readLink } from "../../shared/links";
import type { Language } from "../../shared/meetings";
import { meetingsApi } from "../api/meetings";
import { message, T, usePrefs } from "../prefs";
import { useApp } from "../store";
import { Dialog, go } from "../ui";
import { usePlace } from "./usePlace";
import { InlineError } from "../AsyncState";

export const botLabel = () => T("Send meeting bot", "会議にボットを送る");

export function RetryMeet({
  url,
  folder,
  language,
}: {
  url: string;
  folder: string | null;
  language: Language;
}) {
  const { attempt, show } = useApp(),
    runner = useMeetStatus(),
    [busy, setBusy] = useState(false);
  return (
    <>
      <button
        type="button"
        className="button primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            if (!runner.available) return go("/settings/runners");
            await attempt(async () => {
              const id = await sendRecorder(url, { folder, language });
              go(`/m/${id}`);
            });
          } finally {
            setBusy(false);
          }
        }}
      >
        {runner.hint ?? T("Rejoin", "再参加")}
      </button>
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() => show(<LinkDialog bot folder={folder} initial={{ url, language }} />)}
      >
        {T("Change meeting link", "会議のリンクを変更")}
      </button>
    </>
  );
}

export function LinkDialog({
  folder = null,
  bot = false,
  initial,
}: {
  folder?: string | null;
  bot?: boolean;
  initial?: { url: string; language: Language };
}) {
  const { show, changed, session } = useApp(),
    { spoken } = usePrefs(),
    videos = sessionSpeech(session).videoLinks,
    [url, setUrl] = useState(initial?.url ?? ""),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState(""),
    meet = meetLink(url),
    link = bot || meet ? null : readLink(url),
    { place, validPlace, fields } = usePlace(initial?.language ?? spoken, folder, busy),
    unsupported = link && link.kind !== "file" && !videos,
    valid = validPlace && (bot ? !!meet : !!link && !unsupported);
  const what =
    link &&
    {
      youtube: T("YouTube video", "YouTube の動画"),
      tiktok: T("TikTok video", "TikTok の動画"),
      file: T(
        `File or page on ${new URL(link.url).hostname}`,
        `${new URL(link.url).hostname} のファイルまたはページ`,
      ),
    }[link.kind];
  return (
    <Dialog
      title={bot ? botLabel() : T("Transcribe from URL", "URLから文字起こし")}
      wide
      dismissible={!busy}
      onClose={() => show(null)}
      onSubmit={async () => {
        if (!valid || busy) return;
        setBusy(true);
        setProblem("");
        try {
          const id =
            bot && meet
              ? await sendRecorder(meet, place)
              : await meetingsApi.fromLink(url, place.language, place.folder);
          show(null);
          changed();
          go(`/m/${id}`);
        } catch (e) {
          setProblem(message(e));
          setBusy(false);
        }
      }}
      submit={{
        label: (
          <>
            {busy && <span className="spin" aria-hidden="true" />}
            {bot ? botLabel() : T("Start transcription", "文字起こしを開始")}
          </>
        ),
        disabled: !valid || busy,
      }}
    >
      <label className="field">
        <span>
          {bot
            ? T("Google Meet link", "Google Meet のリンク")
            : T("Video or audio link", "動画または音声のリンク")}
        </span>
        <textarea
          className="url-box"
          autoFocus
          rows={3}
          maxLength={2000}
          value={url}
          placeholder={
            bot
              ? "https://meet.google.com/abc-defg-hij"
              : videos
                ? T(
                    "Paste a URL here (YouTube, TikTok, Dropbox, Google Drive or a file)",
                    "URLを貼り付けてください（YouTube、TikTok、Dropbox、Google ドライブ、ファイル）",
                  )
                : T(
                    "Paste a URL here (Dropbox, Google Drive or a file)",
                    "URLを貼り付けてください（Dropbox、Google ドライブ、ファイル）",
                  )
          }
          onChange={(e) => {
            setUrl(e.target.value.replace(/\n/g, ""));
            setProblem("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form!.requestSubmit();
            }
          }}
        />
      </label>
      <p className={url.trim() && !valid ? "problem small-text" : "hint"}>
        {bot
          ? url.trim() && !meet
            ? T("Enter a Google Meet link.", "Google Meet のリンクを入力してください。")
            : T(
                "OpenMimi joins as a guest. The host must admit it. Recording starts after the bot posts a notice in chat.",
                "OpenMimi はゲストとして参加します。主催者が参加を承認すると、ボットがチャットで通知してから録音を開始します。",
              )
          : meet
            ? T(
                "For Google Meet, select “Send meeting bot”.",
                "Google Meet では「会議にボットを送る」を選択してください。",
              )
            : unsupported
              ? T(
                  "YouTube and TikTok links need ElevenLabs transcription. Upload the file to transcribe it.",
                  "YouTube と TikTok のリンクには ElevenLabs の文字起こしが必要です。ファイルをアップロードしてください。",
                )
              : url.trim()
                ? (what ?? T("This is not a complete link.", "正しいリンクではありません。"))
                : T(
                    "Anyone must be able to open the link without signing in.",
                    "サインインなしで誰でも開けるリンクが必要です。",
                  )}
      </p>
      {fields}
      <InlineError text={problem} />
      <p className="hint">
        {bot
          ? T(
              "Get permission from all participants before recording.",
              "録音前に参加者全員の同意を得てください。",
            )
          : T(
              "Only transcribe content you have the right to use.",
              "使用する権利のあるコンテンツのみを文字起こししてください。",
            )}
      </p>
    </Dialog>
  );
}
