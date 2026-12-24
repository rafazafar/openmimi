import { lazy, Suspense, useState } from "react";
import type { IngestResult, RecorderDescriptor } from "../../shared/recorders/types";
import { recorderRequest, sendRecording } from "../api";
import { T } from "../prefs";
import { Row } from "../Settings";
import { useApp } from "../store";
import { Link } from "../ui";
import type { Source } from "./families";

const DeviceImport = lazy(async () => ({ default: (await import("./DeviceImport")).DeviceImport }));
type Report = { state: string; result?: { items?: IngestResult[]; code?: string; next?: string } };

export function RecorderPanel({ source, adapters }: { source: Source; adapters: RecorderDescriptor[] }) {
  const { attempt, folders, session } = useApp(), [busy, setBusy] = useState(false), [audio, setAudio] = useState(false), [progress, setProgress] = useState("");
  const [items, setItems] = useState<IngestResult[]>([]), [more, setMore] = useState(false);
  const [empty, setEmpty] = useState(false);
  const device = source.paths.find((p) => ["omi-gatt", "pocket-libre", "hidock-jensen"].includes(p));
  const okf = source.paths.includes("onemira-okf"), clip = source.paths.includes("clip-usb");
  const destination = source.folderId ? folders?.find((f) => f.id === source.folderId)?.name ?? T("Configured folder", "設定済みのフォルダ") : T("Unassigned", "未分類");
  const run = async (work: () => Promise<IngestResult[]>) => {
    setBusy(true);
    setItems([]);
    setEmpty(false);
    await attempt(async () => { const next = await work(); setItems(next); setEmpty(!next.length); });
    setBusy(false);
    setProgress("");
  };
  const sync = async () => {
    const { job } = await recorderRequest<{ job: string }>("/" + source.id + "/sync", { selection: { audio } });
    for (let i = 0; i < 120; i++) {
      await new Promise((done) => setTimeout(done, 1500));
      const report = await recorderRequest<Report>("/jobs/" + job);
      if (report.state === "failed") throw new Error(report.result?.code === "reconnect" ? T("Reconnect this source.", "再接続してください。") : T("Import failed. Check recorder settings.", "取り込みに失敗しました。設定を確認してください。"));
      if (report.state === "done") {
        setMore(!!report.result?.next);
        return report.result?.items ?? [];
      }
    }
    throw new Error(T("Import continues in the background.", "バックグラウンドで取り込み中です。"));
  };
  const importFiles = async (files: File[]) => {
    const { clipFile, selectedFiles } = await import("../../shared/recorders/files");
    const file = files[0]!;
    const record = clip ? await clipFile(file, file.name, file.lastModified) : await (async () => {
      const adapter = (await import("../../shared/recorders/protocols/okf")).okf(selectedFiles(files));
      const page = await adapter.list!({});
      if (page.items.length !== 1) throw new Error(T("Choose one Markdown file.", "Markdown ファイルを1つ選んでください。"));
      return adapter.read!(page.items[0]!, { audio: true });
    })();
    return record ? [await sendRecording(source.id, record, (fraction) => setProgress(Math.round(fraction * 100) + "%"))] : [];
  };
  return <><Row name={source.id} off={!adapters.length} hint={<>
    {adapters.map((d) => d.name).join(" · ") || T("Check server credentials", "サーバーの認証情報を確認してください")} · {destination}<br />
    {session.workspace?.newRecords === "private" && session.accounts ? T("Private by default. Project members inherit access.", "既定は非公開です。プロジェクトのアクセス権を継承します。") : T("Workspace members may have access.", "ワークスペースのメンバーが閲覧できる場合があります。")}
    {empty && T(" No recordings found.", " 該当する記録がありません。")}
    {(clip || okf || source.audio || device) && T(" Audio alone starts transcription and may incur charges.", " 音声のみの場合は文字起こしを開始し、料金が発生する場合があります。")}
    {items.map((item, i) => <span key={i}> · {item.id ? <Link to={"/m/" + item.id}>{item.status === "existing" ? T("Already imported", "取り込み済み") : T("Open meeting", "記録を開く")}</Link> : T("Skipped", "スキップ")}</span>)}
  </>}>
    {busy ? <span role="status">{T("Importing…", "取り込み中…")} {progress}</span> : <span className="picture">
      {source.cloud && <>{source.audio && <label className="inline-check"><input type="checkbox" checked={audio} onChange={(e) => { setAudio(e.target.checked); setMore(false); }} />{T("Include audio", "音声を含める")}</label>}
        <button type="button" className="button" onClick={() => void run(sync)}>{more ? T("Next page", "次のページ") : T("Sync recordings", "録音を同期")}</button></>}
      {(clip || okf) && window.isSecureContext && <label className="button">{T("Import files", "ファイルを取り込む")}<input hidden type="file" multiple={okf} accept={okf ? ".md,.wav" : undefined} onChange={(e) => {
        const files = Array.from(e.currentTarget.files ?? []);
        e.currentTarget.value = "";
        if (files.length) void run(() => importFiles(files));
      }} /></label>}
    </span>}
  </Row>
    {device && window.isSecureContext && <Suspense fallback={null}>
      <DeviceImport source={source.id} path={device} model={source.model} firmware={source.firmware} done={(item) => setItems([item])} />
    </Suspense>}
  </>;
}
