import { type ReactNode, useEffect, useId, useState } from "react";
import type { Language, Usage } from "../shared/types";
import { api } from "./api";
import { languageChoices } from "./New";
import { length, message, type Prefs, setPref, size, T, usePrefs } from "./prefs";
import { AccountBar, Logo } from "./Shell";
import { useApp } from "./store";
import { Empty, Icon, IconButton, type IconName, later, Link, Off, Select, useEscape } from "./ui";

const LOCKED = () => T("Set by OpenMimi", "OpenMimi の固定設定");
function Row({ name, hint, off, children }: { name: string; hint?: ReactNode; off?: boolean; children?: ReactNode }) {
  return <div className={`row ${off ? "off" : ""}`} title={off ? later() : undefined}><div><b>{name}</b>{hint && <small>{hint}</small>}</div>{children}</div>;
}
const Toggle = ({ on, label, why }: { on: boolean; label: string; why?: string }) => <button type="button" role="switch" aria-checked={on} aria-disabled="true" aria-label={label} title={why ?? later()} className="toggle" />;
const OffButton = ({ children }: { children: string }) => <Off className="button" label={children}>{children}</Off>;

function Account() {
  const { session, signOut, busy } = useApp();
  return (
    <>
      <Row name={T("Signed in with", "サインイン方法")} hint={session.access ? T("Your administrator controls who can sign in.", "サインインできる人は管理者が決めます。") : T("Everyone who has the password can read, edit and delete every record.", "パスワードを知っている人は誰でも、すべての記録を閲覧・編集・削除できます。")}><span>{session.access ? "Cloudflare Access" : T("Shared password", "共有パスワード")}</span></Row>
      <Row name={T("Profile picture", "プロフィール画像")} off><OffButton>{T("Upload", "アップロード")}</OffButton></Row>
      <Row name={T("User Name", "ユーザー名")} off hint={T("OpenMimi has no personal accounts yet.", "個人アカウントはまだありません。")}><OffButton>{T("Change", "変更")}</OffButton></Row>
      <Row name={T("Email", "メールアドレス")} off><OffButton>{T("Change email", "変更")}</OffButton></Row>
      <Row name={T("Password", "パスワード")} hint={session.access ? undefined : T("Change it on the server with npx wrangler secret put APP_PASSWORD.", "サーバーで npx wrangler secret put APP_PASSWORD を実行して変更します。")} off><OffButton>{T("Change", "変更")}</OffButton></Row>
      <div className="row last"><span>{busy && T("Finish the recording or upload first.", "録音またはアップロードの完了後にサインアウトできます。")}</span><button type="button" className="button danger" disabled={busy} onClick={signOut}><Icon n="out" />{T("Sign out", "サインアウト")}</button></div>
    </>
  );
}

function Preferences() {
  const prefs = usePrefs(), spoken = useId(), lang = useId(), theme = useId();
  return (
    <>
      <div className="panel"><label htmlFor={lang}><b>{T("Display language", "表示言語")}</b><small>{T("Change the display language of OpenMimi in this browser.", "このブラウザでの OpenMimi の表示言語を変更します。")}</small></label><Select<Prefs["lang"]> id={lang} value={prefs.lang} options={[["en", "English"], ["ja", "日本語"]]} onChange={(l) => setPref({ lang: l })} /></div>
      <Row name={T("Appearance", "外観")} hint={T("Saved in this browser.", "このブラウザに保存されます。")}><Select<Prefs["theme"]> id={theme} aria-label={T("Appearance", "外観")} value={prefs.theme} options={[["light", T("Light", "ライト")], ["dark", T("Dark", "ダーク")], ["device", T("Same as device", "端末の設定に合わせる")]]} onChange={(t) => setPref({ theme: t })} /></Row>
      <h2>{T("Transcription & minutes settings", "文字起こしと議事録の設定")}</h2>
      <Row name={T("Transcription language", "文字起こし言語")} hint={T("Chosen first for new recordings and uploads. Saved in this browser.", "新しい録音とアップロードで最初に選ばれます。このブラウザに保存されます。")}><Select<Language> id={spoken} aria-label={T("Transcription language", "文字起こし言語")} value={prefs.spoken} options={languageChoices()} onChange={(l) => setPref({ spoken: l })} /></Row>
      <Row name={T("Real-time transcription", "リアルタイム文字起こし")} off hint={T("The transcript appears after the recording ends.", "文字起こしは録音の終了後に表示されます。")}><Toggle on={false} label={T("Real-time transcription", "リアルタイム文字起こし")} /></Row>
      <Row name={T("Minutes language", "議事録の言語")} off hint={T("Minutes follow the language of the meeting.", "議事録は会議の言語で作成されます。")}><OffButton>{T("Follow transcript", "文字起こしに合わせる")}</OffButton></Row>
      <h2>{T("Email Settings", "メール設定")}</h2>
      <Row name={T("Email language", "メールの言語")} off><OffButton>{T("Not set", "未設定")}</OffButton></Row>
      <Row name={T("Time zone", "タイムゾーン")} hint={T("Taken from this device.", "この端末の設定を使います。")}><span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span></Row>
    </>
  );
}

function Workspace() {
  const { version } = useApp(), [usage, setUsage] = useState<Usage | null>(null), [problem, setProblem] = useState("");
  useEffect(() => { let stale = false; api.usage().then((u) => { if (!stale) { setUsage(u); setProblem(""); } }, (e) => { if (!stale) setProblem(message(e)); }); return () => { stale = true; }; }, [version]);
  return (
    <>
      <Row name={T("My workspace logo", "ワークスペースのロゴ")} off><OffButton>{T("Upload", "アップロード")}</OffButton></Row>
      <Row name={T("Workspace name", "ワークスペース名")} off><OffButton>OpenMimi</OffButton></Row>
      <h2>{T("Usage", "利用状況")}</h2>
      <div className="panel usage-panel">{problem ? <p role="alert" className="problem">{problem}</p> : <dl>
        <div><dt>{T("Transcribed", "文字起こし")}</dt><dd>{usage ? length(usage.seconds) : "--"}</dd></div><div><dt>{T("Records", "記録")}</dt><dd>{usage?.meetings ?? "--"}</dd></div><div><dt>{T("Recordings stored", "録音の使用容量")}</dt><dd>{usage ? size(usage.bytes) : "--"}</dd></div></dl>}</div>
    </>
  );
}

function WorkspacePreferences() {
  const { session } = useApp();
  return (
    <>
      <Row name={T("Speech-to-text engine", "音声認識エンジン")} hint={T("Recordings are sent to ElevenLabs to be transcribed.", "録音は文字起こしのため ElevenLabs に送信されます。")}><span>ElevenLabs Scribe v3</span></Row>
      <Row name={T("Speaker identification", "話者の識別")} hint={T("Always on.", "常にオンです。")}><Toggle on label={T("Speaker identification", "話者の識別")} why={LOCKED()} /></Row>
      <Row name={T("Write minutes automatically", "議事録を自動で作成")} hint={session.summaries ? T("On, because the server has an OpenAI key. Transcripts are sent to OpenAI.", "サーバーに OpenAI のキーがあるためオンです。文字起こしは OpenAI に送信されます。") : T("Off. Add OPENAI_API_KEY on the server to turn it on.", "オフです。サーバーに OPENAI_API_KEY を追加するとオンになります。")}><Toggle on={session.summaries} label={T("Write minutes automatically", "議事録を自動で作成")} why={T("Set on the server", "サーバーで設定します")} /></Row>
      <Row name={T("Video recording for online meetings", "オンライン会議の録画")} off hint={T("Only the sound is recorded.", "録音されるのは音声のみです。")}><Toggle on={false} label={T("Video recording for online meetings", "オンライン会議の録画")} /></Row>
      <Row name={T("Folder permissions", "フォルダの権限")} off hint={T("Everyone can create, change and delete folders.", "誰でもフォルダを作成・変更・削除できます。")}><Toggle on={false} label={T("Folder permissions", "フォルダの権限")} /></Row>
    </>
  );
}

type Page = { id: string; icon: IconName; name: string; body?: () => ReactNode };
const personal = (): Page[] => [
  { id: "", icon: "gear", name: T("Settings", "設定"), body: Account }, { id: "preferences", icon: "sliders", name: T("Preferences", "環境設定"), body: Preferences },
  { id: "bot", icon: "bot", name: T("Meeting Bot", "会議ボット") }, { id: "scheduler", icon: "calendar", name: T("Scheduler", "スケジューラー") }, { id: "notification", icon: "bell", name: T("Notification", "通知") }];
const shared = (): Page[] => [
  { id: "workspace", icon: "gear", name: T("Workspace settings", "ワークスペース設定"), body: Workspace }, { id: "workspace-preferences", icon: "sliders", name: T("Preferences", "環境設定"), body: WorkspacePreferences },
  { id: "members", icon: "people", name: T("Members", "メンバー") }, { id: "automations", icon: "bolt", name: T("Automations", "自動化") }, { id: "templates", icon: "template", name: T("Template library", "テンプレート") }, { id: "vocabulary", icon: "list", name: T("My Vocabulary", "用語集") },
  { id: "bookmarks", icon: "mark", name: T("Bookmarks", "ブックマーク") }, { id: "resources", icon: "folder", name: T("Resource Management", "リソース管理") }, { id: "analytics", icon: "pie", name: T("Analytics", "分析") }, { id: "security", icon: "shield", name: T("Security", "セキュリティ") }, { id: "configuration", icon: "tools", name: T("Configuration", "構成") }];

export function Settings({ page }: { page: string }) {
  const [open, setOpen] = useState(false), groups = [[T("Personal", "個人"), personal()], [T("Workspace settings", "ワークスペース設定"), shared()]] as const;
  const now = groups.flatMap(([, l]) => l).find((p) => p.id === page && p.body), title = now?.name ?? T("Settings", "設定"), Body = now?.body;
  useEffect(() => { document.title = `${title} · OpenMimi`; setOpen(false); }, [title, page]);
  useEscape(open, () => setOpen(false));
  return (
    <div className={`settings ${open ? "drawer-open" : ""}`}>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <nav className="sidebar" aria-label={T("Settings", "設定")}>
        <Link to="/" className="brand" aria-label="OpenMimi"><Logo /></Link>
        <Link to="/" className="nav-item back"><Icon n="left" /><span>{T("Back", "戻る")}</span></Link>
        {groups.map(([head, list]) => <div key={head}><p>{head}</p>{list.map((p) => p.body
          ? <Link key={p.id} to={`/settings${p.id && `/${p.id}`}`} className="nav-item" aria-current={p === now || p.id === now?.id ? "page" : undefined}><Icon n={p.icon} /><span>{p.name}</span></Link>
          : <Off key={p.id} className="nav-item" label={p.name}><Icon n={p.icon} /><span>{p.name}</span></Off>)}</div>)}
        <Off className="nav-item push" label={T("Integrations & Apps", "連携とアプリ")}><Icon n="apps" /><span>{T("Integrations & Apps", "連携とアプリ")}</span></Off>
      </nav>
      <header><IconButton className="hamburger" icon="menu" label={T("Menu", "メニュー")} onClick={() => setOpen(true)} /><h1>{title}</h1><AccountBar /></header>
      <main>{Body ? <Body key={page} /> : <Empty art="gear" title={T("This page does not exist", "ページが見つかりません")} action={<Link className="button" to="/settings">{T("Open Settings", "設定を開く")}</Link>} />}</main>
    </div>
  );
}
