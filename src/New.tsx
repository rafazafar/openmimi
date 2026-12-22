import { useEffect, useRef, useState } from "react";
import { clock } from "../shared/transcript";
import { type Folder, folderPath, type Language, LANGUAGES, MAX_SIZE } from "../shared/types";
import { size, spokenName, T, usePrefs } from "./prefs";
import { canShareSound, type Recorder } from "./recorder";
import { type Place, useApp } from "./store";
import { Confirm } from "./Library";
import { Dialog, Icon, type MenuItem, Select } from "./ui";

export const languageChoices = () => (Object.keys(LANGUAGES) as Language[]).map((l) => [l, spokenName(l)] as const);
/** Folders in tree order, each with how deep it sits. */
export function inOrder(folders: Folder[], parent: string | null = null, depth = 0): { f: Folder; depth: number }[] {
  return folders.filter((f) => f.parentId === parent).flatMap((f) => [{ f, depth }, ...inOrder(folders, f.id, depth + 1)]);
}
function Where({ place, onChange }: { place: Place; onChange: (p: Place) => void }) {
  const { folders } = useApp();
  return (
    <div className="pair">
      <label className="field"><span>{T("Spoken language", "話されている言語")}</span><Select value={place.language} options={languageChoices()} onChange={(language) => onChange({ ...place, language })} /></label>
      <label className="field"><span>{T("Save in", "保存先")}</span><Select value={place.folder ?? ""} options={[["", T("All Records", "すべての記録")], ...inOrder(folders ?? []).map(({ f }) => [f.id, folderPath(folders!, f.id).map((x) => x.name).join(" / ")] as const)]} onChange={(id) => onChange({ ...place, folder: id || null })} /></label>
    </div>
  );
}

type Sound = "mic" | "both" | "tab";
export function RecordDialog({ folder = null, sound = "mic" }: { folder?: string | null; sound?: Sound }) {
  const { show, start } = useApp(), { spoken } = usePrefs();
  const [place, setPlace] = useState<Place>({ language: spoken, folder }), [from, setFrom] = useState<Sound>(sound), [starting, setStarting] = useState(false), [problem, setProblem] = useState("");
  const ways: [Sound, string, string][] = [
    ["mic", T("Microphone", "マイク"), T("For a meeting in the room", "対面の会議に")],
    ...(canShareSound ? [["both", T("Microphone and browser tab", "マイクとブラウザのタブ"), T("For an online call", "オンライン会議に")], ["tab", T("Browser tab only", "ブラウザのタブのみ"), T("For a webinar or video", "ウェビナーや動画に")]] as [Sound, string, string][] : []),
  ];
  return (
    <Dialog title={sound === "mic" ? T("Instant record", "すぐに録音") : T("Record online meeting", "オンライン会議を録音")} onClose={() => { if (!starting) show(null); }}
      onSubmit={async () => { setStarting(true); setProblem(""); const bad = await start({ mic: from !== "tab", tab: from !== "mic", ...place }); if (bad) { setProblem(bad); setStarting(false); } else show(null); }}
      actions={<><button type="button" className="button" disabled={starting} onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary" disabled={starting}>{T("Start recording", "録音を開始")}</button></>}>
      <fieldset className="ways" disabled={starting}>
        <legend>{T("What to record", "録音する音声")}</legend>
        {ways.map(([k, title, hint]) => <label key={k}><input type="radio" name="sound" checked={from === k} onChange={() => setFrom(k)} /><span>{title}<small>{hint}</small></span></label>)}
      </fieldset>
      {from !== "mic" && <p className="hint">{T("Next, choose the tab with the call and turn on “Also share tab audio”. Wear headphones so voices are not recorded twice.", "次の画面で会議のタブを選び、「タブの音声も共有する」をオンにしてください。声が二重に録音されないよう、イヤホンをお使いください。")}</p>}
      <Where place={place} onChange={setPlace} />
      {problem && <p role="alert" className="problem">{problem}</p>}
      <p className="hint">{T("Tell everyone in the meeting that you are recording. The transcript appears after you finish.", "録音することを参加者全員に伝えてください。文字起こしは録音の終了後に表示されます。")}</p>
    </Dialog>
  );
}

export function UploadDialog({ file: first = null, folder = null }: { file?: File | null; folder?: string | null }) {
  const { show, send } = useApp(), { spoken } = usePrefs(), [file, setFile] = useState(first), [place, setPlace] = useState<Place>({ language: spoken, folder }), [over, setOver] = useState(false);
  const problem = file && (file.size > MAX_SIZE ? T("This file is larger than 4 GB.", "ファイルが4 GBを超えています。") : !file.size ? T("This file is empty.", "ファイルが空です。") : "");
  return (
    <Dialog title={T("Upload & transcribe", "アップロードして文字起こし")} wide onClose={() => show(null)} onSubmit={() => { if (file && !problem) { show(null); void send(file, place); } }}
      actions={<><button type="button" className="button" onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary" disabled={!file || Boolean(problem)}>{T("Transcribe", "文字起こしを開始")}</button></>}>
      <label className={`dropzone ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); const f = e.dataTransfer.files[0]; if (f) setFile(f); }}>
        <Icon n="cloud" size={34} />
        {file ? <><b>{file.name}</b><small>{size(file.size)}</small><span className="link">{T("Choose another file", "別のファイルを選ぶ")}</span></>
          : <><span>{T("Drag & drop a file here or ", "ファイルをここにドロップ、または")}<span className="link">{T("Browse", "ファイルを選択")}</span></span><small>{T("Audio or video, up to 4 GB", "音声または動画、4 GBまで")}</small></>}
        <input type="file" accept="audio/*,video/*,.m4a,.opus,.flac" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setFile(f); }} />
      </label>
      {problem && <p role="alert" className="problem">{problem}</p>}
      <Where place={place} onChange={setPlace} />
    </Dialog>
  );
}

/** The ways to start, in the order Notta lists them. */
export function useWays(folder: string | null = null): { icon: Exclude<MenuItem, null | false>; tone: string }[] {
  const { show, busy } = useApp(), run = (dialog: React.ReactNode) => (busy ? undefined : () => show(dialog)), why = busy ? T("Finish the recording or upload first", "録音またはアップロードの完了後に使えます") : undefined;
  return [
    { tone: "blue", icon: { label: T("Instant record", "すぐに録音"), icon: "mic", why, run: run(<RecordDialog folder={folder} />) } },
    { tone: "green", icon: { label: T("Upload & transcribe", "アップロードして文字起こし"), icon: "fileUp", why, run: run(<UploadDialog folder={folder} />) } },
    { tone: "red", icon: { label: T("Record online meeting", "オンライン会議を録音"), icon: "bot", why: canShareSound ? why : T("This browser cannot record a tab", "このブラウザではタブの音声を録音できません"), run: canShareSound ? run(<RecordDialog folder={folder} sound="both" />) : undefined } },
    { tone: "red", icon: { label: T("Transcribe from URL", "URLから文字起こし"), icon: "play2" } },
    { tone: "orange", icon: { label: T("Record screen", "画面を録画"), icon: "screen" } },
  ];
}

export function RecordingPage({ recorder }: { recorder: Recorder }) {
  const { finish, show, warnings } = useApp(), [seconds, setSeconds] = useState(() => recorder.seconds()), [paused, setPaused] = useState(recorder.paused), [ending, setEnding] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null), levels = useRef<number[]>([]);
  useEffect(() => {
    const t = setInterval(() => {
      setSeconds(recorder.seconds());
      if (!paused) levels.current.push(recorder.level());
      const el = canvas.current; if (!el) return;
      const g = el.getContext("2d")!, dpr = devicePixelRatio, w = el.clientWidth, h = el.clientHeight, step = 5, fit = Math.floor(w / step);
      levels.current = levels.current.slice(-fit);
      if (el.width !== w * dpr) { el.width = w * dpr; el.height = h * dpr; }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = getComputedStyle(el).color;
      levels.current.forEach((v, i) => { const bar = Math.max(2, v * h); g.fillRect(w - (levels.current.length - i) * step, (h - bar) / 2, 3, bar); });
    }, 100);
    return () => clearInterval(t);
  }, [recorder, paused]);
  const end = async (keep: boolean) => { setEnding(true); await finish(keep); };
  return (
    <section className="card recording">
      <h1>{paused ? T("Paused", "一時停止中") : T("Recording", "録音中")}</h1>
      <p className="timer" role="timer">{clock(seconds)}</p>
      {warnings.map((w) => <p key={w} role="alert" className="notice bad"><Icon n="alert" />{w}</p>)}
      <canvas ref={canvas} aria-hidden="true" className={paused ? "paused" : ""} />
      <div className="row">
        <button className="button" disabled={ending} onClick={() => { if (paused) recorder.resume(); else recorder.pause(); setPaused(!paused); }}><Icon n={paused ? "mic" : "pause"} />{paused ? T("Resume", "再開") : T("Pause", "一時停止")}</button>
        <button className="button primary" disabled={ending} onClick={() => void end(true)}><Icon n="stop" />{T("Finish and transcribe", "終了して文字起こし")}</button>
        <button className="button plain danger" disabled={ending} onClick={() => show(<Confirm title={T("Discard this recording?", "この録音を破棄しますか？")} action={T("Discard", "破棄")} onYes={() => void end(false)}>{T("It cannot be recovered.", "元に戻すことはできません。")}</Confirm>)}>{T("Discard", "破棄")}</button>
      </div>
      <p className="hint">{T("The recording is saved in this browser every few seconds, so closing the tab by accident will not lose it. You can open other pages while it runs.", "録音は数秒ごとにこのブラウザに保存されるため、誤ってタブを閉じても失われません。録音中に他のページを開くこともできます。")}</p>
    </section>
  );
}
