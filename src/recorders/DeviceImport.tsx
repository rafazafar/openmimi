import { useEffect, useRef, useState } from "react";
import { captureWav, omiGatt, pocketDevice } from "../../shared/recorders/hardware";
import { check } from "../../shared/recorders/normalize";
import { jensenFilters } from "../../shared/recorders/protocols/jensen";
import { OMI } from "../../shared/recorders/protocols/omiGatt";
import { POCKET, pocketFirmware } from "../../shared/recorders/protocols/pocketLibre";
import type { IngestResult, NormalizedRecording, RecorderAdapter, Reference } from "../../shared/recorders/types";
import { T } from "../prefs";
import { Row } from "../Settings";
import { useApp } from "../store";
import { bluetooth } from "./gatt";
import { browserOpus } from "./opus";
import { chooseJensen } from "./usb";

type Props = { unofficial: boolean; experimental: boolean; upload(record: NormalizedRecording): Promise<IngestResult>; path: string; model?: string; firmware?: string; done(item: IngestResult): void };
type Session = { control: AbortController; adapter?: RecorderAdapter; disconnect?(): void };
async function end(session: Session) {
  session.control.abort();
  try { await session.adapter?.close?.(); } finally { session.disconnect?.(); }
}

/** Use only the opt-ins from the saved connection or enabled legacy descriptor. */
export function DeviceImport({ unofficial, experimental, upload, path, model = "", firmware = "", done }: Props) {
  const { attempt } = useApp();
  const [date, setDate] = useState(""), [keyFile, setKeyFile] = useState<File>(), [files, setFiles] = useState<Reference[]>([]);
  const [phase, setPhase] = useState<"idle" | "connecting" | "live" | "select" | "saving">("idle");
  const active = useRef<Session | null>(null);
  useEffect(() => () => {
    const current = active.current;
    active.current = null;
    if (current) void end(current).catch(() => undefined);
  }, []);
  const usb = path === "hidock-jensen", pocket = path === "pocket-libre";
  const profile = { model, firmware, unofficial, experimental };
  const supported = usb ? !!navigator.usb && !!jensenFilters(profile).length : !!navigator.bluetooth && (!pocket || (unofficial && pocketFirmware(firmware)));
  const label = usb ? T("Experimental USB", "実験的な USB 接続") : pocket ? T("Unofficial Bluetooth", "非公式 Bluetooth 接続") : "Bluetooth";

  async function reset(session: Session) {
    if (active.current !== session) return;
    active.current = null;
    setFiles([]);
    setPhase("idle");
    await end(session);
  }
  async function connect() {
    if (active.current) return;
    const session: Session = { control: new AbortController() };
    const { signal } = session.control;
    const timeout = setTimeout(() => session.control.abort(), 60000);
    active.current = session;
    setPhase("connecting");
    let selecting = false;
    try {
      if (usb) session.adapter = await chooseJensen(profile, signal);
      else {
        const gatt = await bluetooth(pocket ? POCKET.service : OMI.service, signal);
        session.disconnect = gatt.close;
        if (!pocket) {
          clearTimeout(timeout);
          setPhase("live");
          const record = await captureWav(omiGatt(gatt, browserOpus()), signal);
          if (active.current !== session) return;
          setPhase("saving");
          done(await upload(record));
          return;
        }
        check(keyFile && keyFile.size <= 64);
        const key = (await keyFile.text()).trim();
        session.adapter = await pocketDevice(gatt, { key, firmware, unofficial }, signal);
      }
      const page = await session.adapter.list!({ start: date }, signal);
      check(page.items.length, T("No recordings found.", "該当する記録がありません。"));
      signal.throwIfAborted();
      setFiles(page.items);
      setPhase("select");
      selecting = true;
    } finally {
      clearTimeout(timeout);
      if (!selecting) {
        if (active.current === session) await reset(session);
        else await end(session);
      }
    }
  }
  async function download(file: Reference) {
    const session = active.current;
    if (!session?.adapter) return;
    setPhase("saving");
    const timeout = setTimeout(() => session.control.abort(), 30 * 60 * 1000);
    try {
      const record = await session.adapter.read!(file, {}, session.control.signal);
      check(record);
      session.control.signal.throwIfAborted();
      done(await upload(record));
    } finally { clearTimeout(timeout); await reset(session); }
  }
  if (!supported) return <Row name={label} off hint={T("Check browser support and the configured model and firmware.", "ブラウザの対応状況と機種・ファームウェアの設定を確認してください。")} />;
  return <Row name={label} hint={usb ? model + " " + firmware : pocket ? T("Choose a date and a local session key file. The key stays on this device.", "日付と端末内のセッションキーファイルを選択します。キーは送信されません。") : T("Connect to start capturing. Stop and import to upload a WAV.", "接続して録音を開始し、停止して WAV を取り込みます。")}>
    <div className="picture" style={{ flexWrap: "wrap", minWidth: 0 }}>
      {phase === "idle" && <>
        {pocket && <>
          <input type="date" aria-label={T("Recording date", "録音日")} value={date} onChange={(e) => setDate(e.target.value)} />
          <input type="file" style={{ maxWidth: "100%" }} aria-label={T("Session key file", "セッションキーファイル")} onChange={(e) => setKeyFile(e.target.files?.[0])} />
        </>}
        <button className="button" disabled={pocket && (!date || !keyFile)} onClick={() => void attempt(connect)}>{T("Connect", "接続")}</button>
      </>}
      {phase === "live" && <button className="button" onClick={() => active.current?.control.abort("save")}>{T("Stop and import", "停止して取り込む")}</button>}
      {phase === "select" && <select style={{ maxWidth: "100%" }} aria-label={T("Import recording", "録音を取り込む")} defaultValue="" onChange={(e) => {
        const file = files[Number(e.target.value)];
        if (file) void attempt(() => download(file));
      }}>
        <option value="" disabled>{T("Import recording…", "録音を取り込む…")}</option>
        {files.map((f, i) => <option key={i} value={i}>{f.externalId}</option>)}
      </select>}
      {phase === "saving" && <span role="status">{T("Importing…", "取り込み中…")}</span>}
      {phase !== "idle" && phase !== "saving" && <button className="button" onClick={() => { if (active.current) void attempt(() => reset(active.current!)); }}>{T("Cancel", "キャンセル")}</button>}
    </div>
  </Row>;
}
