import { type ReactNode, useEffect, useId, useState } from "react";
import type { Written } from "../shared/languages";
import type { Language, Session, Usage } from "../shared/types";
import { Analytics } from "./Analytics";
import { api } from "./api";
import { Automations } from "./Automations";
import { Members } from "./Members";
import { writtenChoices } from "./Minutes";
import { BookmarkSettings } from "./Notes";
import { languageChoices } from "./New";
import { Avatar, needsAccounts, squarePicture } from "./people";
import { length, message, type Prefs, setPref, size, T, usePrefs } from "./prefs";
import { AccountBar, Logo, WorkspaceLogo } from "./Shell";
import { TemplateLibrary } from "./Templates";
import { Vocabulary } from "./Vocabulary";
import { useApp } from "./store";
import { Empty, Icon, IconButton, type IconName, later, Link, Off, Select, useEscape } from "./ui";

const LOCKED = () => T("Set by OpenMimi", "OpenMimi の固定設定");
function Row({ name, hint, off, why, children }: { name: string; hint?: ReactNode; off?: boolean; why?: string; children?: ReactNode }) {
  return <div className={`row ${off ? "off" : ""}`} title={off ? why ?? later() : undefined}><div><b>{name}</b>{hint && <small>{hint}</small>}</div>{children}</div>;
}
/** A switch. Without `onChange` it only shows how things are, and says why. */
export const Toggle = ({ on, label, why, onChange }: { on: boolean; label: string; why?: string; onChange?: (on: boolean) => void }) => <button type="button" role="switch" aria-checked={on} aria-disabled={!onChange || undefined} aria-label={label} title={onChange ? undefined : why ?? later()} className={`toggle ${onChange ? "live-switch" : ""}`} onClick={onChange && (() => onChange(!on))} />;
const adminsOnly = () => T("Only an admin can change this.", "変更できるのは管理者だけです。");
const OffButton = ({ children }: { children: string }) => <Off className="button" label={children}>{children}</Off>;

/** A picture that is also the button for choosing another. */
export const PictureInput = ({ label, onPick, children }: { label: string; onPick: (file: File) => void; children: ReactNode }) => (
  <label className="picture-input" title={label}>{children}<span aria-hidden="true"><Icon n="edit" /></span><input type="file" accept="image/*" aria-label={label} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); }} /></label>
);
function Account() {
  const { session, signOut, busy, refresh, attempt } = useApp(), me = session.accounts ? session.me : null, [name, setName] = useState<string | null>(null);
  const update = (job: () => Promise<unknown>, done: string) => attempt(async () => { await job(); await refresh(); }, done), store = async () => { const n = name?.trim(); if (n && n !== me!.name) await update(() => api.changeMe({ name: n }), T("Name saved.", "名前を保存しました。")); setName(null); };
  if (me) return (
    <>
      <Row name={T("Profile picture", "プロフィール画像")} hint={T("Shown next to what you create.", "作成した記録の横に表示されます。")}>
        <span className="picture">{me.picture !== null && <button type="button" className="button plain" onClick={() => void update(() => api.setPicture(null), T("Picture removed.", "画像を削除しました。"))}>{T("Remove", "削除")}</button>}
          <PictureInput label={T("Upload picture", "画像をアップロード")} onPick={(file) => void update(async () => api.setPicture(await squarePicture(file)), T("Picture saved.", "画像を保存しました。"))}><Avatar person={me} size={56} /></PictureInput></span></Row>
      <Row name={T("User Name", "ユーザー名")}>{name === null ? <button type="button" className="edit-value" onClick={() => setName(me.name)} aria-label={T("Change user name", "ユーザー名を変更")}><span>{me.name}</span><Icon n="edit" /></button>
        : <form className="inline" onSubmit={(e) => { e.preventDefault(); void store(); }}><input autoFocus aria-label={T("User Name", "ユーザー名")} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setName(null); }} /><button type="button" className="button" onClick={() => setName(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary" disabled={!name.trim()}>{T("Save", "保存")}</button></form>}</Row>
      <Row name={T("Email", "メールアドレス")} hint={T("Comes from your sign-in with Cloudflare Access.", "Cloudflare Access のサインイン情報です。")}><span>{me.email}</span></Row>
      <Row name={T("Password", "パスワード")} hint={T("Managed by your sign-in provider.", "サインインに使うサービスで管理されています。")}><span>Cloudflare Access</span></Row>
      <div className="row last"><span>{busy && T("Finish the recording or upload first.", "録音またはアップロードの完了後にサインアウトできます。")}</span><button type="button" className="button danger" disabled={busy} onClick={signOut}><Icon n="out" />{T("Sign out", "サインアウト")}</button></div>
    </>
  );
  return (
    <>
      <Row name={T("Sign-in method", "サインイン方法")} hint={session.access ? T("Your administrator controls who can sign in.", "サインインできる人は管理者が決めます。") : T("Everyone who has the password can read, edit and delete every record.", "パスワードを知っている人は誰でも、すべての記録を閲覧・編集・削除できます。")}><span>{session.access ? "Cloudflare Access" : T("Shared password", "共有パスワード")}</span></Row>
      <Row name={T("Profile picture", "プロフィール画像")} off why={needsAccounts()}><OffButton>{T("Upload", "アップロード")}</OffButton></Row>
      <Row name={T("User Name", "ユーザー名")} off why={needsAccounts()}><OffButton>{T("Change", "変更")}</OffButton></Row>
      <Row name={T("Email", "メールアドレス")} off why={needsAccounts()}><OffButton>{T("Change email", "変更")}</OffButton></Row>
      <Row name={T("Password", "パスワード")} hint={session.access ? undefined : T("Change it on the server with npx wrangler secret put APP_PASSWORD.", "サーバーで npx wrangler secret put APP_PASSWORD を実行して変更します。")} off><OffButton>{T("Change", "変更")}</OffButton></Row>
      <div className="row last"><span>{busy && T("Finish the recording or upload first.", "録音またはアップロードの完了後にサインアウトできます。")}</span><button type="button" className="button danger" disabled={busy} onClick={signOut}><Icon n="out" />{T("Sign out", "サインアウト")}</button></div>
    </>
  );
}

function Preferences() {
  const { session, attempt, refresh } = useApp(), prefs = usePrefs(), spoken = useId(), lang = useId(), theme = useId();
  return (
    <>
      <div className="panel"><label htmlFor={lang}><b>{T("Display language", "表示言語")}</b><small>{T("Change the display language of OpenMimi in this browser.", "このブラウザでの OpenMimi の表示言語を変更します。")}</small></label><Select<Prefs["lang"]> id={lang} value={prefs.lang} options={[["en", "English"], ["ja", "日本語"]]} onChange={(l) => setPref({ lang: l })} /></div>
      <Row name={T("Appearance", "外観")} hint={T("Saved in this browser.", "このブラウザに保存されます。")}><Select<Prefs["theme"]> id={theme} aria-label={T("Appearance", "外観")} value={prefs.theme} options={[["light", T("Light", "ライト")], ["dark", T("Dark", "ダーク")], ["device", T("Same as device", "端末の設定に合わせる")]]} onChange={(t) => setPref({ theme: t })} /></Row>
      <h2>{T("Transcription & minutes settings", "文字起こしと議事録の設定")}</h2>
      <Row name={T("Transcription language", "文字起こし言語")} hint={T("Default for new recordings and uploads. Saved in this browser.", "新しい録音とアップロードで最初に選ばれます。このブラウザに保存されます。")}><Select<Language> id={spoken} aria-label={T("Transcription language", "文字起こし言語")} value={prefs.spoken} options={languageChoices()} onChange={(l) => setPref({ spoken: l })} /></Row>
      <Row name={T("Real-time transcription", "リアルタイム文字起こし")} hint={T("Shows the words while you record. ElevenLabs bills this on top of the full transcript made afterwards.", "録音中に文字を表示します。終了後の文字起こしとは別に、ElevenLabs の料金がかかります。")}><Toggle on={session.me?.settings.live ?? false} label={T("Real-time transcription", "リアルタイム文字起こし")} onChange={(live) => void attempt(async () => { await api.changeMe({ live }); await refresh(); })} /></Row>
      <Row name={T("Minutes language", "議事録の言語")} hint={T("Minutes of new records are generated in this language.", "新しい記録の議事録は、この言語で生成されます。")}><Select aria-label={T("Minutes language", "議事録の言語")} value={session.me?.settings.minutesLanguage ?? ""} options={writtenChoices()} onChange={(l) => void attempt(async () => { await api.changeMe({ minutesLanguage: (l || null) as Written | null }); await refresh(); }, T("Saved.", "保存しました。"))} /></Row>
      <h2>{T("Email Settings", "メール設定")}</h2>
      <Row name={T("Email language", "メールの言語")} off={!session.mail} why={noMail()}><Select<"en" | "ja"> aria-label={T("Email language", "メールの言語")} disabled={!session.mail} value={session.me?.settings.mailLanguage ?? "en"} options={[["en", "English"], ["ja", "日本語"]]} onChange={(mailLanguage) => void attempt(async () => { await api.changeMe({ mailLanguage }); await refresh(); }, T("Saved.", "保存しました。"))} /></Row>
      <Row name={T("Time zone", "タイムゾーン")} hint={T("Uses this device’s time zone.", "この端末の設定を使います。")}><span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span></Row>
    </>
  );
}

const noMail = () => T("Email is not set up on this server.", "このサーバーではメールが設定されていません。");
function Notifications() {
  const { session, attempt, refresh } = useApp(), s = session.me?.settings ?? {};
  const row = (k: "mailReady" | "mailShared" | "mailComments", name: string, hint: string) => <Row name={name} hint={hint}><Toggle on={s[k] !== false} label={name} onChange={(on) => void attempt(async () => { await api.changeMe({ [k]: on }); await refresh(); })} /></Row>;
  return (
    <>
      <p className="hint">{T(`Sent to ${session.me?.email}.`, `${session.me?.email} に送信されます。`)}</p>
      {row("mailReady", T("Recording finished", "記録の完了"), T("When your new recording is transcribed, or could not be.", "新しい記録の文字起こしが完了したとき、または失敗したとき。"))}
      {row("mailShared", T("Shared with you", "共有"), T("When someone gives you access to a record or folder.", "記録やフォルダへのアクセス権が付与されたとき。"))}
      {row("mailComments", T("Comments", "コメント"), T("New comments on your records, and replies in threads you are part of.", "自分の記録への新しいコメントと、参加しているスレッドへの返信。"))}
    </>
  );
}

function Workspace() {
  const { version, session, attempt, refresh } = useApp(), space = session.workspace!, [name, setName] = useState<string | null>(null), [usage, setUsage] = useState<Usage | null>(null), [problem, setProblem] = useState("");
  useEffect(() => { let stale = false; api.usage().then((u) => { if (!stale) { setUsage(u); setProblem(""); } }, (e) => { if (!stale) setProblem(message(e)); }); return () => { stale = true; }; }, [version]);
  const update = (job: () => Promise<unknown>, done: string) => attempt(async () => { await job(); await refresh(); }, done), store = async () => { const n = name?.trim(); if (n && n !== space.name) await update(() => api.changeWorkspace({ name: n }), T("Name saved.", "名前を保存しました。")); setName(null); };
  return (
    <>
      <Row name={T("My workspace logo", "ワークスペースのロゴ")} hint={T("Everyone sees it at the top right.", "画面右上に表示され、全員に見えます。")}>
        {!session.admin ? <span title={adminsOnly()}><WorkspaceLogo size={56} /></span> : <span className="picture">{space.logo !== null && <button type="button" className="button plain" onClick={() => void update(() => api.setLogo(null), T("Logo removed.", "ロゴを削除しました。"))}>{T("Remove", "削除")}</button>}
          <PictureInput label={T("Upload logo", "ロゴをアップロード")} onPick={(file) => void update(async () => api.setLogo(await squarePicture(file)), T("Logo saved.", "ロゴを保存しました。"))}><WorkspaceLogo size={56} /></PictureInput></span>}</Row>
      <Row name={T("Workspace name", "ワークスペース名")}>{!session.admin ? <span title={adminsOnly()}>{space.name}</span> : name === null ? <button type="button" className="edit-value" onClick={() => setName(space.name)} aria-label={T("Change workspace name", "ワークスペース名を変更")}><span>{space.name}</span><Icon n="edit" /></button>
        : <form className="inline" onSubmit={(e) => { e.preventDefault(); void store(); }}><input autoFocus aria-label={T("Workspace name", "ワークスペース名")} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setName(null); }} /><button type="button" className="button" onClick={() => setName(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary" disabled={!name.trim()}>{T("Save", "保存")}</button></form>}</Row>
      <h2>{T("Usage", "利用状況")}</h2>
      <div className="panel usage-panel">{problem ? <p role="alert" className="problem">{problem}</p> : <dl>
        <div><dt>{T("Transcribed", "文字起こし")}</dt><dd>{usage ? length(usage.seconds) : "--"}</dd></div><div><dt>{T("Records", "記録")}</dt><dd>{usage?.meetings ?? "--"}</dd></div><div><dt>{T("Storage used", "録音の使用容量")}</dt><dd>{usage ? size(usage.bytes) : "--"}</dd></div></dl>}</div>
    </>
  );
}

function WorkspacePreferences() {
  const { session, attempt, refresh } = useApp();
  return (
    <>
      <Row name={T("Speech-to-text engine", "音声認識エンジン")} hint={T("Recordings are sent to ElevenLabs to be transcribed.", "録音は文字起こしのため ElevenLabs に送信されます。")}><span>ElevenLabs Scribe v3</span></Row>
      <Row name={T("Speaker identification", "話者の識別")} hint={T("Always on.", "常にオンです。")}><Toggle on label={T("Speaker identification", "話者の識別")} why={LOCKED()} /></Row>
      <Row name={T("Generate minutes automatically", "議事録を自動生成")} hint={session.summaries ? T("On. Transcripts are sent to the AI server set by your administrator.", "オンです。文字起こしは、管理者が設定した AI サーバーに送信されます。") : T("Off. Add OPENAI_API_KEY on the server to turn it on.", "オフです。サーバーに OPENAI_API_KEY を追加するとオンになります。")}><Toggle on={session.summaries} label={T("Generate minutes automatically", "議事録を自動生成")} why={T("Set on the server", "サーバーで設定します")} /></Row>
      <Row name={T("Video recording for online meetings", "オンライン会議の録画")} hint={T("Films the shared tab as well as its sound. It can be switched for each recording. Takes about 700 MB an hour.", "共有したタブの映像も保存します。録音ごとに変更できます。1時間あたり約700 MBです。")}><Toggle on={session.workspace?.recordVideo ?? false} label={T("Video recording for online meetings", "オンライン会議の録画")} why={adminsOnly()} onChange={session.admin ? (recordVideo) => void attempt(async () => { await api.changeWorkspace({ recordVideo }); await refresh(); }) : undefined} /></Row>
      <Row name={T("Folder permissions", "フォルダの権限")} off={!session.accounts} why={needsAccounts()} hint={T("Set for each folder and record. Open its menu and choose Share.", "フォルダや記録ごとに設定します。メニューから「共有」を選んでください。")} />
      <Row name={T("Who can open new records", "新しい記録にアクセスできるユーザー")} off={!session.accounts} why={needsAccounts()} hint={T("Applies to records made from now on. A private folder always stays private.", "今後作成する記録に適用されます。非公開フォルダの中は常に非公開です。")}>
        <Select aria-label={T("Who can open new records", "新しい記録にアクセスできるユーザー")} disabled={!session.accounts || !session.admin} value={session.workspace?.newRecords ?? "everyone"} options={[["everyone", T("Everyone in the workspace", "ワークスペースの全員")], ["private", T("Only the creator", "作成者のみ")]]} onChange={(newRecords) => void attempt(async () => { await api.changeWorkspace({ newRecords }); await refresh(); }, T("Saved.", "保存しました。"))} /></Row>
      <Row name={T("Public links", "公開リンク")} off={!session.accounts} why={needsAccounts()} hint={T("Owners can share a record with people outside the workspace by link. Turning this off closes every link.", "オーナーは、リンクを使ってワークスペース外のユーザーに記録を共有できます。オフにすると、すべてのリンクが無効になります。")}><Toggle on={session.workspace?.publicLinks ?? false} label={T("Public links", "公開リンク")} why={session.accounts ? adminsOnly() : needsAccounts()} onChange={session.accounts && session.admin ? (publicLinks) => void attempt(async () => { await api.changeWorkspace({ publicLinks }); await refresh(); }) : undefined} /></Row>
    </>
  );
}

type Page = { id: string; icon: IconName; name: string; body?: () => ReactNode; /** Why it is greyed out, when it does exist. */ why?: string };
const personal = (s: Session): Page[] => [
  { id: "", icon: "gear", name: T("Settings", "設定"), body: Account }, { id: "preferences", icon: "sliders", name: T("Preferences", "環境設定"), body: Preferences },
  { id: "bot", icon: "bot", name: T("Meeting Bot", "会議ボット") }, { id: "scheduler", icon: "calendar", name: T("Scheduler", "スケジューラー") }, { id: "notification", icon: "bell", name: T("Notification", "通知"), ...(s.mail ? { body: Notifications } : { why: noMail() }) }];
const shared = (s: Session): Page[] => [
  { id: "workspace", icon: "gear", name: T("Workspace settings", "ワークスペース設定"), body: Workspace }, { id: "workspace-preferences", icon: "sliders", name: T("Preferences", "環境設定"), body: WorkspacePreferences },
  { id: "members", icon: "people", name: T("Members", "メンバー"), ...(!s.accounts ? { why: needsAccounts() } : !s.admin ? { why: T("Only an admin can open this.", "開けるのは管理者だけです。") } : { body: Members }) }, { id: "automations", icon: "bolt", name: T("Automations", "自動化"), body: Automations }, { id: "templates", icon: "template", name: T("Template library", "テンプレート"), body: TemplateLibrary }, { id: "vocabulary", icon: "list", name: T("My Vocabulary", "用語集"), body: Vocabulary },
  { id: "bookmarks", icon: "mark", name: T("Bookmarks", "ブックマーク"), body: BookmarkSettings }, { id: "resources", icon: "folder", name: T("Resource Management", "リソース管理") }, { id: "analytics", icon: "pie", name: T("Analytics", "分析"), body: Analytics }, { id: "security", icon: "shield", name: T("Security", "セキュリティ") }, { id: "configuration", icon: "tools", name: T("Configuration", "構成") }];

export function Settings({ page }: { page: string }) {
  const { session } = useApp(), [open, setOpen] = useState(false), groups = [[T("Personal", "個人"), personal(session)], [T("Workspace settings", "ワークスペース設定"), shared(session)]] as const;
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
          : <Off key={p.id} className="nav-item" label={p.name} why={p.why}><Icon n={p.icon} /><span>{p.name}</span></Off>)}</div>)}
        <Off className="nav-item push" label={T("Integrations & Apps", "連携とアプリ")}><Icon n="apps" /><span>{T("Integrations & Apps", "連携とアプリ")}</span></Off>
      </nav>
      <header><IconButton className="hamburger" icon="menu" label={T("Menu", "メニュー")} onClick={() => setOpen(true)} /><h1>{title}</h1><AccountBar /></header>
      <main>{Body ? <Body key={page} /> : <Empty art="gear" title={T("Page not found", "ページが見つかりません")} action={<Link className="button" to="/settings">{T("Open Settings", "設定を開く")}</Link>} />}</main>
    </div>
  );
}
