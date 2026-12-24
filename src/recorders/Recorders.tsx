import { useEffect, useState } from "react";
import type { Provider } from "../../shared/recorders/types";
import { createConnection, recorderRequest } from "../api";
import { setPref, T, usePrefs } from "../prefs";
import { useApp } from "../store";
import { Icon, IconButton, Link } from "../ui";
import { catalogResult, loadCatalog, type CatalogState } from "./catalog";
import { ConnectionActions } from "./ConnectionActions";
import { ConnectionDialog, sharedWarning } from "./ConnectionDialog";
import { type Catalog, families, showPromo } from "./families";
import { shortcuts } from "./form";
import { Device, Devices, Glyph } from "./icons";
import { feedback } from "./Proof";
import { RecorderPanel } from "./RecorderPanel";

const guide = "https://github.com/rafazafar/openmimi/blob/main/docs/voice-recorder-adapters.md";

function useCatalog(enabled = true, retain = false) {
  const { session, version } = useApp(), [got, setGot] = useState<CatalogState>();
  useEffect(() => {
    if (!enabled || !session.signedIn) { setGot(undefined); return; }
    let serial = 0;
    function load() {
      const ticket = ++serial;
      if (!retain) setGot(undefined);
      loadCatalog(session, version, () => recorderRequest<Catalog>("")).then((data) => {
        if (serial === ticket) setGot((previous) => catalogResult(session, version, data, retain ? previous : undefined));
      });
    }
    load();
    addEventListener("focus", load);
    return () => { serial++; removeEventListener("focus", load); };
  }, [enabled, session, version, retain]);
  return enabled && session.signedIn && got?.session === session && (retain || got.version === version) ? got : undefined;
}
const heading = () => T("Bring the recorder you already own", "お使いのレコーダーを\u200bそのまま活用");
export function RecorderPromo({ placement = "notice", onOpen }: { placement?: "notice" | "sidebar" | "shortcut"; onOpen?: () => void }) {
  const { recorderPromoDismissed } = usePrefs(), data = useCatalog(!recorderPromoDismissed)?.data;
  if (!showPromo(recorderPromoDismissed, data)) return null;
  const dismiss = <IconButton icon="x" size={16} label={T("Dismiss recorder suggestion", "レコーダーの案内を閉じる")} onClick={() => setPref({ recorderPromoDismissed: true })} />;
  const action = T("View recorders", "レコーダーを見る");
  if (placement === "sidebar") return <section className="recorder-card">
    <Link to="/recorders">
      <h2>{T("Use a voice recorder?", "録音を取り込む")}</h2>
      <p>{T("Import recordings from Plaud, Omi, Pocket and more.", "Plaud、Omi、Pocket などの録音を取り込めます。")}</p>
      <span className="link">{action}<Icon n="right" size={14} /></span>
    </Link>
    {dismiss}
  </section>;
  if (placement === "shortcut") return <div className="recorder-shortcut">
    <Link to="/recorders" className="way blue"><Icon n="wave" size={20} /><span>{T("Recorders", "レコーダー")}</span></Link>
    {dismiss}
  </div>;
  return <div className="notice recorder-promo">
    <Devices />
    <p><b>{heading()}</b> <Link className="link" to="/recorders" onClick={onOpen}>{action} →</Link></p>
    {dismiss}
  </div>;
}

function description(p: Provider) {
  return {
    plaud: T("Sync notes via MCP or bring in audio with the local CLI.", "MCP でノートを同期するか、ローカル CLI で音声を取り込みます。"),
    omi: T("Sync conversations, receive webhooks or capture live over Bluetooth.", "会話の同期、ウェブフックの受信、Bluetooth でのライブ録音に対応。"),
    pocket: T("Sync recordings or receive completed notes by webhook.", "録音を同期するか、完成したノートをウェブフックで受け取ります。"),
    clip: T("Choose recordings from your USB drive. No account key needed.", "USB ドライブから録音を選択。アカウントのキーは不要です。"),
    essential: T("Read transcripts, notes and tasks from your Essential MCP server.", "Essential MCP サーバーから文字起こし、ノート、タスクを取り込みます。"),
    onemira: T("Import OKF Markdown and WAV files or connect an MCP server.", "OKF の Markdown と WAV ファイルの取り込み、MCP サーバーとの接続に対応。"),
    hidock: T("Choose recordings over USB with supported firmware. Both opt-ins are required.", "対応ファームウェアで USB 経由の録音を選択。2 つの同意が必要です。"),
  }[p];
}
type TileProps = { family: ReturnType<typeof families>[number]; enabled: boolean; onCreated(id: string): void };
function Tile({ family, enabled, onCreated }: TileProps) {
  const { provider, name, models, capabilities, paths, sources, connected } = family;
  const { show, changed, say } = useApp(), [busy, setBusy] = useState(false);
  const labels = { audio: T("Audio", "音声"), transcript: T("Transcript", "文字起こし"), summary: T("Minutes", "議事録"), live: T("Live", "ライブ"), webhooks: T("Webhooks", "ウェブフック") };
  const direct = shortcuts[provider];
  const connect = () => show(<ConnectionDialog provider={provider} onCreated={onCreated} />);
  async function quick() {
    if (!direct || busy) return;
    setBusy(true);
    try {
      const { connection } = await createConnection({ label: name, provider, paths: [direct] });
      onCreated(connection.id);
    } catch (e) { say(feedback(e), true); }
    finally { changed(); setBusy(false); }
  }
  const local = provider === "plaud" ? T("Enable CLI bridge", "CLI ブリッジを有効化") : provider === "omi" ? T("Enable Bluetooth", "Bluetooth を有効化") : T("Use on this device", "この端末で使う");
  const localFirst = provider === "clip" || provider === "onemira";
  const primary = connected ? T("Add another", "接続を追加") : localFirst ? local : T("Connect", "接続");
  const secondary = localFirst ? T("Customize", "カスタマイズ") : local;
  return <section className={connected ? "connected" : ""} aria-labelledby={"family-" + provider}>
    <header>
      <span className="recorder-art"><Device provider={provider} /></span>
      <span className={"recorder-badge" + (provider === "hidock" && !connected ? " experimental" : "")}>
        {connected ? <><Glyph name="check" />{T("Connected", "接続済み")}</> : sources.length ? T("Needs attention", "要確認") : provider === "hidock" ? T("Experimental", "実験的") : T("Set up", "未設定")}
      </span>
    </header>
    <div><h2 id={"family-" + provider}>{name}</h2><small>{models.join(" · ")}</small></div>
    <div className="recorder-features">{capabilities.map((k) => <span key={k}><Glyph name={k} />{labels[k]}</span>)}</div>
    {!connected && <p>{description(provider)}</p>}
    {paths.some((d) => d.unofficial) && <small className="recorder-caution">{provider === "pocket" ? T("Bluetooth and Wi-Fi AP are unofficial.", "Bluetooth と Wi-Fi AP は非公式です。") : T("Unofficial USB interface", "非公式 USB 接続")}</small>}
    {paths.some((d) => d.state === "stub") && <small className="recorder-badge partner">{T("Embedded SDK · Requires partner access", "Embedded SDK · パートナー権限が必要")}</small>}
    {sources.map((source) => <div className="recorder-source" key={source.id} id={"recorder-" + source.id} tabIndex={-1} role="group" aria-label={source.label}>
      <RecorderPanel source={source} adapters={paths.filter((d) => source.paths.includes(d.id))} />
      {source.managedBy === "user" ? <ConnectionActions source={source} /> : <small>{T("Managed by server config", "サーバー設定で管理されています")}</small>}
    </div>)}
    <footer>
      <button className={connected ? "button" : "button primary"} aria-label={primary + " · " + name} disabled={!enabled || busy} onClick={connected || !localFirst ? connect : () => void quick()}>
        <Glyph name="plus" />{primary}</button>
      {!connected && direct && <button className="button plain" aria-label={secondary + " · " + name} disabled={!enabled || busy} onClick={localFirst ? connect : () => void quick()}>{secondary}</button>}
    </footer>
  </section>;
}

export function RecordersPage() {
  const title = T("Recorders", "レコーダー"), catalog = useCatalog(true, true), data = catalog?.data;
  const { session, show, changed, dialog } = useApp();
  const [created, setCreated] = useState<string>();
  // Connecting moves the tile to the first group. Keep keyboard focus with it.
  useEffect(() => {
    if (!created || dialog || !data?.sources.some((s) => s.id === created)) return;
    const group = document.getElementById("recorder-" + created);
    group?.focus({ preventScroll: true });
    group?.scrollIntoView({ block: "center" });
    setCreated(undefined);
  }, [created, data, dialog]);
  useEffect(() => { document.title = title + " · OpenMimi"; }, [title]);
  // The app shell can outlive a session. Drop dialogs and one-time proofs on every exit.
  useEffect(() => {
    const close = () => show(null);
    addEventListener("pagehide", close);
    return () => { removeEventListener("pagehide", close); close(); };
  }, [session, show]);
  const all = families(data);
  return <div className="card recorders apps"><div className="recorder-wrap">
    <header className="recorder-hero">
      <div><span>{title} {data === undefined && <i className="spin" role="status" aria-label={T("Loading connections", "接続先を読み込み中")} />}</span>
        <h1>{heading()}</h1>
        <p>{T("Sync an account or import files from a device. Your connections follow your account. Device access and local keys stay here.", "アカウントを同期したり、端末からファイルを取り込んだりできます。接続はアカウントに保存され、端末の権限やローカルキーはこの端末に残ります。")}</p>
        <a className="link" href={guide} target="_blank" rel="noopener">{T("Setup guide", "設定ガイド")} ↗</a>
      </div>
      <Devices />
    </header>
    <p className="recorder-note">{T("Official and unofficial describe the interfaces. OpenMimi is not affiliated with these manufacturers.", "公式・非公式は接続方法の区分です。OpenMimi はこれらのメーカーと提携していません。")}</p>
    {!session.accounts && <p className="notice">{sharedWarning()}</p>}
    {catalog?.stale && <div className="notice bad" role="status">
      <p>{T("Couldn’t refresh connections. Showing the last available settings.", "接続先を更新できなかったため、前回の設定を表示しています。")}</p>
      <button className="button" onClick={changed}>{T("Retry", "再試行")}</button></div>}
    {(data === null || data?.envError) && <div className="notice bad" role="status"><p>{data === null ? T("Couldn’t load your connections. Showing supported devices.", "接続先を読み込めなかったため対応機種を表示しています。") : T("Some server profiles couldn’t load. Ask the operator to check recorder settings.", "サーバー設定の読み込みに失敗しました。管理者にレコーダー設定の確認を依頼してください。")}</p>
      <button className="button" onClick={changed}>{T("Retry", "再試行")}</button></div>}
    {[
      { title: T("Connected", "接続済み"), tiles: all.filter((f) => f.connected) },
      { title: T("Needs attention", "要確認"), tiles: all.filter((f) => f.sources.length && !f.connected) },
      { title: T("Official connections", "公式の接続方法"), tiles: all.filter((f) => !f.sources.length && f.paths.some((p) => p.official)) },
      { title: T("Experimental & unofficial", "実験的・非公式"), tiles: all.filter((f) => !f.sources.length && f.paths.every((p) => p.unofficial)) },
    ].map(({ title, tiles }, i) => !!tiles.length && <div key={i} className="recorder-group">
      <h2>{title} <span>{tiles.length}</span></h2>
      <div className={"recorder-grid" + (i === 0 ? " configured" : "")}>{tiles.map((family) => <Tile key={family.provider} family={family} enabled={!!data} onCreated={setCreated} />)}</div>
    </div>)}
  </div></div>;
}
