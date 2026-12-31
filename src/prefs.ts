import { useSyncExternalStore } from "react";
import { isRecordingPins, type RecordingAction } from "../shared/accounts";
import { ENGLISH, type ExportFormat, type Words } from "../shared/transcript";
import { isLanguage, type Language, type Status } from "../shared/meetings";

/** Choices that belong to this browser. The server does not know who is using it. */
export type Prefs = {
  lang: "en" | "ja";
  minutesFirst: "display" | "en" | "ja" | "default";
  theme: "light" | "dark" | "device";
  spoken: Language;
  /** Shows the original above each translated line. */ bilingual: boolean;
  /** What an hour of work costs, for the usage page. 0: not set. */ rate: number;
  currency: Currency;
  recorderPromoDismissed: boolean;
  /** Used only when everyone signs in with the same password. */
  recordingPins?: RecordingAction[];
};
export const CURRENCIES = ["USD", "JPY", "EUR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];
const KEY = "openmimi-prefs",
  heard = new Set<() => void>();
const stored = (): Partial<Prefs> => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}) as Partial<Prefs>;
  } catch {
    return {};
  }
};
const s = stored();
let prefs: Prefs = {
  lang: s.lang === "ja" || s.lang === "en" ? s.lang : navigator.language.startsWith("ja") ? "ja" : "en",
  minutesFirst:
    s.minutesFirst === "en" || s.minutesFirst === "ja" || s.minutesFirst === "default"
      ? s.minutesFirst
      : "display",
  theme: s.theme === "dark" || s.theme === "device" ? s.theme : "light",
  spoken: isLanguage(s.spoken) ? s.spoken : "ja+en",
  bilingual: s.bilingual !== false,
  recorderPromoDismissed: s.recorderPromoDismissed === true,
  recordingPins: isRecordingPins(s.recordingPins) ? s.recordingPins : undefined,
  rate: typeof s.rate === "number" && s.rate > 0 ? s.rate : 0,
  currency: CURRENCIES.find((c) => c === s.currency) ?? "USD",
};
const paint = () => {
  document.documentElement.lang = prefs.lang;
  document.documentElement.dataset.theme = prefs.theme;
};
paint();
export function setPref(change: Partial<Prefs>) {
  prefs = { ...prefs, ...change };
  paint();
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* private windows may refuse, and the choice then lasts until reload */
  }
  heard.forEach((f) => f());
}
export const usePrefs = () =>
  useSyncExternalStore(
    (f) => {
      heard.add(f);
      return () => heard.delete(f);
    },
    () => prefs,
  );

/** Picks the text for the interface language. */
export const T = (en: string, ja: string) => (prefs.lang === "ja" ? ja : en);
/** The same for a pair that belongs together, English first. */
export const TT = (pair: readonly [string, string]) => T(pair[0], pair[1]);
export const N = (n: number, one: string, many: string, ja: string) =>
  prefs.lang === "ja" ? `${n}${ja}` : `${n} ${n === 1 ? one : many}`;

const SPOKEN: Record<Language, [string, string]> = {
  "ja+en": ["Japanese + English", "日本語 + 英語"],
  ja: ["Japanese", "日本語"],
  en: ["English", "英語"],
  auto: ["Detect automatically", "自動で判定"],
};
export const spokenName = (l: Language) => T(...SPOKEN[l]);
const STATES: Record<Exclude<Status, "ready">, [string, string]> = {
  uploading: ["Upload incomplete", "アップロード未完了"],
  transcribing: ["Transcribing", "文字起こし中"],
  summarizing: ["Generating minutes", "議事録を生成中"],
  failed: ["Failed", "失敗"],
};
export const stateName = (x: Status) => (x === "ready" ? "" : T(...STATES[x]));
const FORMATS: Record<ExportFormat, [string, string]> = {
  md: ["Markdown with minutes", "Markdown（議事録つき）"],
  txt: ["Plain text", "テキスト"],
  srt: ["Subtitles (SRT)", "字幕（SRT）"],
};
export const formatName = (f: ExportFormat) => T(...FORMATS[f]);

export function length(seconds: number | null): string {
  if (seconds === null) return "--";
  const t = Math.round(seconds),
    h = Math.floor(t / 3600),
    m = Math.floor(t / 60) % 60,
    r = t % 60,
    u = prefs.lang === "ja" ? ["時間", "分", "秒", ""] : ["h", "min", "s", " "];
  return [h && `${h}${u[0]}`, m && `${m}${u[1]}`, !h && (r || !m) && `${r}${u[2]}`]
    .filter(Boolean)
    .join(u[3]);
}
export const when = (ms: number) =>
  new Date(ms)
    .toLocaleString(prefs.lang === "ja" ? "ja-JP" : "en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
    .replace(",", "");
export const size = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${bytes < 1e7 ? Math.ceil(bytes / 1e5) / 10 : Math.round(bytes / 1e6)} MB`;
/** Server messages are written in English, so the Japanese ones are looked up here. What a provider says is shown as it came. */
const JA: Record<string, string> = {
  "Wait for uploads to finish. Transfer all records and folders in Settings > Resources.":
    "アップロードの完了後、「設定」の「リソース」ですべての記録とフォルダを移管してください。",
  "Could not reach the server. Check your connection.": "サーバーに接続できません。接続を確認してください。",
  "Your sign-in has expired.": "サインインの有効期限が切れました。",
  "Sign in first.": "先にサインインしてください。",
  "That password is not right.": "パスワードが正しくありません。",
  "Too many attempts. Wait a minute and try again.":
    "試行回数が多すぎます。1分ほど待ってから、もう一度お試しください。",
  "Not found.": "見つかりませんでした。すでに削除された可能性があります。",
  "That project or folder no longer exists.": "そのプロジェクトまたはフォルダはすでに削除されています。",
  "This project has folders in it that you cannot change, so you cannot delete it.":
    "変更権限のないフォルダが含まれているため、このプロジェクトは削除できません。",
  "A folder cannot be moved into itself.": "フォルダをその中に移動することはできません。",
  "Folders can go 8 levels deep.": "フォルダは8階層まで作成できます。",
  "A folder stays inside a project. Move it to a project or to another folder.":
    "フォルダはプロジェクトの中にだけ置けます。プロジェクトまたは別のフォルダに移動してください。",
  "This project no longer exists.": "このプロジェクトは削除されたか、アクセス権がありません。",
  "You can view this project but not change it.": "このプロジェクトは閲覧のみ可能です。",
  "The project was changed elsewhere in the meantime. Reload the page to see the latest version.":
    "その間に他の場所でプロジェクト情報が変更されました。ページを再読み込みして最新の内容を確認してください。",
  "You can view this project or folder but not change it.":
    "このプロジェクトまたはフォルダは閲覧のみ可能で、変更はできません。",
  "You can view this record but not change it.": "この記録は閲覧のみ可能で、変更はできません。",
  "You can view this but not share it.": "閲覧のみ可能なため、共有はできません。",
  "Only the owner can change who has access.": "アクセス権を変更できるのはオーナーだけです。",
  "Choose a PNG, JPEG or WebP picture.": "PNG、JPEG、WebP の画像を選んでください。",
  "Pictures can be at most 2 MB.": "画像は2 MBまでです。",
  "The minutes were changed elsewhere in the meantime. Reload the page to see the latest version.":
    "議事録が別の場所で変更されました。最新の内容を読み込みました。",
  "That template no longer exists.": "そのテンプレートはすでに削除されています。",
  "The transcript changed. Reload the page and try again.":
    "文字起こしが変更されました。ページを再読み込みして、もう一度お試しください。",
  "That kind of bookmark no longer exists.": "その種類のブックマークはすでに削除されています。",
  "That comment was deleted.": "そのコメントは削除されました。",
  "Attachments can be at most 50 MB.": "添付ファイルは50 MBまでです。",
  "There can be at most 1000 words.": "登録できる単語は1000語までです。",
  "That word is already on the list.": "その単語はすでに登録されています。",
  "Translation stopped unexpectedly. Try again.": "翻訳が予期せず停止しました。もう一度お試しください。",
  "There is no transcript yet.": "文字起こしはまだありません。",
  "YouTube and TikTok links require ElevenLabs transcription. Download the video and upload the file instead.":
    "YouTube と TikTok のリンクには、ElevenLabs の文字起こしが必要です。動画をダウンロードして、ファイルをアップロードしてください。",
  "Links to web pages and videos require ElevenLabs transcription. Download the video and upload the file instead.":
    "ウェブページや動画のリンクには、ElevenLabs の文字起こしが必要です。動画をダウンロードして、ファイルをアップロードしてください。",
  "YouTube and TikTok links need an ElevenLabs API key on the server. Download the video and upload the file instead.":
    "YouTube と TikTok のリンクには、サーバーに ElevenLabs の API キーが必要です。動画をダウンロードして、ファイルをアップロードしてください。",
  "Links to web pages and videos need an ElevenLabs API key on the server. Download the video and upload the file instead.":
    "ウェブページや動画のリンクには、サーバーに ElevenLabs の API キーが必要です。動画をダウンロードして、ファイルをアップロードしてください。",
  "Today's free Cloudflare Workers AI allowance is used up. Try again after 00:00 UTC, or upgrade to the Workers Paid plan.":
    "Cloudflare Workers AI の本日の無料枠を使い切りました。日本時間の午前9時以降にもう一度試すか、Workers の有料プランに切り替えてください。",
  "Set up this function in AI settings.": "設定の「AI モデル」でこの機能を設定してください。",
  "Configure a minutes model in AI settings.": "設定の「AI モデル」で議事録のモデルを設定してください。",
  "Set up transcription in AI settings.": "設定の「AI モデル」で文字起こしを設定してください。",
  "Select an ElevenLabs connection for real-time transcription in AI settings.":
    "設定の「AI モデル」でリアルタイム文字起こしの接続先に ElevenLabs を選択してください。",
  "AI settings changed. Reload the page and try again.":
    "AI 設定が変更されました。ページを再読み込みして、もう一度操作してください。",
  "The model test failed. Check the endpoint, key, model and reasoning effort.":
    "テストに失敗しました。接続先、API キー、モデル、推論の強度を確認してください。",
  "Cannot open the saved API key. Check the server encryption key or replace the API key.":
    "保存した API キーを復号できません。サーバーの暗号鍵を確認するか、API キーを入れ替えてください。",
  "Choose a different connection name.": "別の接続名を入力してください。",
  "Enter the API key for this endpoint.": "この接続先の API キーを入力してください。",
  "Use the public HTTPS hostname of your AI provider.":
    "AI プロバイダーの公開 HTTPS ホスト名を指定してください。",
  "Reassign the functions that use this connection first.":
    "先にこの接続を使う機能の接続先を変更してください。",
  "The AI provider could not complete the request.": "AI プロバイダーが処理を完了できませんでした。",
  "The AI provider is unavailable. Check AI settings.":
    "AI プロバイダーを使用できません。設定の「AI モデル」を確認してください。",
  "Set OPENAI_API_KEY on the server to use AI features.":
    "AI機能を使うには、サーバーに OPENAI_API_KEY を設定してください。",
  "This is not a link that can be opened. Paste the full address, starting with https://.":
    "開けないリンクです。https:// から始まるURL全体を貼り付けてください。",
  "This link leads somewhere that cannot be opened.": "このリンクの先は開くことができません。",
  "This link does not lead to an audio or video file.": "このリンクは音声・動画ファイルではありません。",
  "No audio or video was found behind this link. Check that anyone can open it without signing in.":
    "このリンクから音声や動画が見つかりませんでした。サインインなしで誰でも開けるリンクか確認してください。",
  "Only the owner can move this to a place where more people can open it.":
    "より多くの人がアクセスできる場所に移動できるのは、所有者のみです。",
  "Only an admin can change this.": "変更できるのは管理者だけです。",
  "This admin is set on the server.": "この管理者はサーバーで設定されています。",
  "Set ADMIN_EMAIL on the server first.": "先にサーバーに ADMIN_EMAIL を設定してください。",
  "Only the owner can share this publicly.": "公開リンクで共有できるのは、所有者のみです。",
  "Share the transcript, the minutes or both.": "文字起こしと議事録の少なくとも一方を選んでください。",
  "This link is not available.": "このリンクは開けません。",
  "Public links are turned off for this workspace.": "このワークスペースでは公開リンクが無効です。",
  "This rule is not complete.": "ルールの設定が不足しています。",
  "Choose at least one thing the rule should do.": "実行する内容を1つ以上選んでください。",
  "There can be at most 50 rules.": "ルールは50件までです。",
  "Unknown period.": "期間が正しくありません。",
  "Your calendars could not be loaded. Try again.":
    "カレンダーを読み込めませんでした。もう一度お試しください。",
  "Choose at least one calendar.": "カレンダーを1つ以上選んでください。",
  "This calendar is not set up on the server.": "このサーバーではこのカレンダーが設定されていません。",
  "Choose an audio or video file.": "音声または動画のファイルを選んでください。",
  "The file is empty.": "ファイルが空です。",
  "Files can be at most 4 GB.": "ファイルは4 GBまでです。",
  "The upload is incomplete. Delete it and try again.":
    "アップロードが完了していません。削除してやり直してください。",
  "This meeting is already being processed.": "この記録はすでに処理中です。",
  "This meeting does not exist.": "この記録は存在しません。",
  "Set OPENAI_API_KEY on the server to generate minutes.":
    "議事録を生成するには、サーバーに OPENAI_API_KEY を設定してください。",
  "The recording is no longer in storage.": "録音が保存先に見つかりません。",
  "The transcript is no longer in storage.": "文字起こしが保存先に見つかりません。",
  "No speech was found in this recording.": "この録音から音声を検出できませんでした。",
  "There is no transcript to generate minutes from.": "議事録の元になる文字起こしがありません。",
};
/** The same for messages with something filled in. */
const JA_PARTS: [RegExp, string][] = [
  [
    /^The link could not be opened \((\d+)\)\..*$/,
    "リンクを開けませんでした（$1）。サインインなしで誰でも開けるリンクか確認してください。",
  ],
  [/^“(.+)” cannot be used\..*$/, "「$1」は使用できません。50文字・5単語以内で、括弧は使えません。"],
  [/^Minutes could not be generated\. (.*)$/, "議事録を生成できませんでした。$1"],
];
export const said = (text: string) =>
  T(text, JA[text] ?? JA_PARTS.reduce((t, [r, ja]) => t.replace(r, ja), text));
export const message = (e: unknown) => said(e instanceof Error ? e.message : String(e));
export const words = (): Words =>
  prefs.lang === "ja" ? { speaker: (n) => `話者${n}`, transcript: "文字起こし" } : ENGLISH;

export const finishFirst = () =>
  T("Finish the recording or upload first", "録音またはアップロードの完了後に使えます");

export const noProject = () => T("Unassigned", "未分類");
