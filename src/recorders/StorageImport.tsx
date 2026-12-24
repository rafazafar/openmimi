import { useEffect, useRef, useState } from "react";
import { folderPath } from "../../shared/library";
import { createConnection, editConnection, sendRecording } from "../api/recorders";
import { inOrder, languageChoices } from "../New";
import { T, usePrefs } from "../prefs";
import { useApp } from "../store";
import { Icon, Link, Select } from "../ui";
import { ConnectionActions } from "./ConnectionActions";
import type { Source } from "./families";
import { Device } from "./icons";
import {
  type Directory,
  type Entry,
  manifest,
  picker,
  remember,
  remembered,
  saveResult,
  scan,
  scope,
} from "./storage";

export const storageName = () => T("USB recorder or SD card", "ICレコーダー・SDカード");
const time = (s: number) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
const eligible = (row: Entry) => !row.result && !row.duplicate && "hash" in row.info;
function Preview({ file }: { file: File }) {
  const [src, set] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? <audio src={src} controls preload="metadata" /> : null;
}
function Guides() {
  const [model, set] = useState("");
  const guides = new Map([
    [
      "ZOOM",
      T(
        "Select Card Reader or File Transfer. On an older H2, select USB Storage.",
        "「Card Reader」または「File Transfer」を選択します。旧型の H2 は「USB Storage」を選択します。",
      ),
    ],
    [
      "Sony",
      T(
        "Open the recorder drive. Look for REC_FILE or VOICE.",
        "レコーダーのドライブで REC_FILE または VOICE を探します。",
      ),
    ],
    [
      "QZT",
      T(
        "Stop recording before you connect the recorder. Look for a folder with WAV or MP3 files.",
        "録音を停止してから接続します。WAV または MP3 ファイルがあるフォルダーを探します。",
      ),
    ],
    [
      "OM SYSTEM / Olympus",
      T(
        "Use the memory card if the recorder does not appear. Export DSS files as WAV or MP3 first.",
        "端末が表示されない場合はメモリーカードを使用します。DSS ファイルは先に WAV または MP3 に変換します。",
      ),
    ],
    [
      T("Other recorder", "その他"),
      T(
        "Select file transfer mode if available. If no drive appears, use a card reader or export audio from the recorder app.",
        "ファイル転送モードを選択します。ドライブが表示されない場合はカードリーダーを使用するか、アプリから音声を出力します。",
      ),
    ],
  ]);
  return (
    <details>
      <summary>{T("Help me connect my recorder", "接続方法を確認")}</summary>
      {model ? (
        <>
          <button className="link" onClick={() => set("")}>
            ‹ {model}
          </button>
          <ol>
            <li>
              {T(
                "Use a USB data cable or insert the memory card.",
                "USB データケーブルを接続するか、メモリーカードを挿入します。",
              )}
            </li>
            <li>{guides.get(model)}</li>
            <li>
              {T(
                "Find the drive in Finder, File Explorer or Files. Select the recordings folder or individual files above.",
                "Finder、エクスプローラー、または「ファイル」でドライブを確認します。上のボタンから録音フォルダーまたはファイルを選択します。",
              )}
            </li>
          </ol>
        </>
      ) : (
        [...guides.keys()].map((k) => (
          <button className="button" key={k} onClick={() => set(k)}>
            {k}
          </button>
        ))
      )}
    </details>
  );
}

type Props = { source?: Source; disabled: boolean; lock(value: boolean): void; activate(): void };
export function StorageImport({ source, disabled, lock, activate }: Props) {
  const { session, folders, changed } = useApp(),
    owner = session.me?.id ?? "everyone";
  const { spoken } = usePrefs();
  const [language, setLanguage] = useState(spoken),
    [folder, setFolder] = useState("");
  const [stage, setStage] = useState<"start" | "scan" | "list" | "review" | "busy" | "results">("start");
  const [saved, setSaved] = useState<Directory>(),
    [dir, setDir] = useState<Directory>(),
    [keep, setKeep] = useState(false);
  const [rows, setRows] = useState<Entry[]>([]),
    [selected, setSelected] = useState<Entry[]>([]);
  const [preview, setPreview] = useState<Entry>(),
    [filter, setFilter] = useState(0);
  const [progress, setProgress] = useState(""),
    [error, setError] = useState("");
  const control = useRef<AbortController | null>(null),
    current = useRef<Source | undefined>(undefined);
  const key = source && scope(owner, source.id);
  const canFolder = !!picker || "webkitdirectory" in document.createElement("input");
  const targets = inOrder(folders ?? []).filter(
    ({ f }) => f.level === 2 && f.ownerId === (session.accounts ? owner : null),
  );
  const unavailable = !!folder && !targets.some(({ f }) => f.id === folder);
  useEffect(() => {
    let live = true;
    setSaved(undefined);
    if (key && picker)
      void remembered(key)
        .then((h) => {
          if (live) setSaved(h);
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [key]);
  useEffect(() => () => control.current?.abort(), []);
  function move(next: typeof stage) {
    setStage(next);
    setPreview(undefined);
    requestAnimationFrame(() => {
      const step = document.getElementById("storage-step");
      step?.focus({ preventScroll: true });
      step?.closest(".recorders")?.scrollTo({ top: 0 });
    });
  }
  function reset() {
    control.current?.abort();
    setRows([]);
    setSelected([]);
    setDir(undefined);
    setError("");
    setProgress("");
    lock(false);
    move("start");
  }
  async function open(files?: Directory | File[]) {
    control.current?.abort();
    const controller = new AbortController();
    control.current = controller;
    const signal = controller.signal;
    let picking = !files;
    setError("");
    try {
      const input = files ?? (await picker!({ mode: "read" }));
      picking = false;
      if (
        !Array.isArray(input) &&
        input === saved &&
        (await input.requestPermission({ mode: "read" })) !== "granted"
      )
        throw new Error();
      if (signal.aborted) return;
      activate();
      move("scan");
      setProgress("");
      setDir(Array.isArray(input) ? undefined : input);
      setKeep(!!saved && saved === input);
      current.current = source;
      setFolder(source?.folderId ?? "");
      const items = await scan(input, key, signal, (n) => setProgress(String(n)));
      if (signal.aborted) return;
      setRows(items);
      setFilter(0);
      setSelected([]);
      move("list");
    } catch (e) {
      if (signal.aborted || (picking && e instanceof DOMException && e.name === "AbortError")) return;
      reset();
      setError(
        T(
          "Cannot read the drive. Reconnect it and choose the folder or files again.",
          "ドライブを読み取れません。再接続してフォルダーまたはファイルを選び直してください。",
        ),
      );
    }
  }
  const ids = new Map(rows.map((r, i) => [r, i])),
    picked = new Set(selected);
  const fresh = rows.filter(eligible),
    bulk = fresh.filter((r) => !r.track);
  const total = selected.reduce((n, r) => n + ("duration" in r.info ? (r.info.duration ?? 0) : 0), 0);
  const unknown = selected.filter((r) => "duration" in r.info && !r.info.duration).length;
  const summary = (
    <b>
      {T(`${selected.length} selected`, `${selected.length} 件選択`)}
      {total > 0 && " · " + time(total)}
      {unknown > 0 && T(` · ${unknown} unknown durations`, `・時間不明 ${unknown} 件`)}
    </b>
  );
  const stale = current.current?.id !== source?.id || current.current?.folderId !== source?.folderId;
  async function run() {
    const signal = control.current!.signal;
    lock(true);
    move("busy");
    setError("");
    setProgress("");
    try {
      let connection = current.current;
      const options = { folderId: folder || null };
      if (!connection)
        connection = (
          await createConnection({
            provider: "storage",
            label: storageName(),
            paths: ["storage-files"],
            options,
          })
        ).connection;
      else if (connection.managedBy === "user" && folder !== (connection.folderId ?? ""))
        connection = (await editConnection(connection.id, { options, revision: connection.revision }))
          .connection;
      current.current = connection;
      if (signal.aborted) return;
      const id = scope(owner, connection.id);
      if (dir && !keep && saved === dir) {
        await remember(id);
        setSaved(undefined);
      }
      if (dir && keep) {
        try {
          await remember(id, dir);
          setSaved(dir);
        } catch {
          setError(
            T("This browser could not save the folder.", "このブラウザではフォルダーを保存できません。"),
          );
        }
      }
      for (const row of selected) {
        if (signal.aborted) return;
        if (row.result || !("hash" in row.info)) continue;
        setProgress(row.file.name);
        row.record ??= manifest(row, language);
        row.result = await sendRecording(connection, row.record, (fraction) =>
          setProgress(row.file.name + " · " + Math.round(fraction * 100) + "%"),
        );
        await saveResult(id, row.info.hash, row.result).catch(() => {});
      }
    } catch {
      setError(
        T(
          "Import stopped. Check the drive, connection and destination. Completed imports are safe.",
          "取り込みを停止しました。ドライブ、接続、保存先を確認してください。完了した記録は保存済みです。",
        ),
      );
    } finally {
      if (!signal.aborted) {
        lock(false);
        move("results");
        changed();
      }
    }
  }
  const problem = error && (
    <p role="alert" className="problem">
      {error}
    </p>
  );
  const choose = T("Choose recorder folder", "録音フォルダーを選択");
  const back = stage === "review" ? () => move("list") : reset;
  if (stage === "start")
    return (
      <div className="method-picker storage-start" id="storage-step" tabIndex={-1}>
        <div className="recorder-hero">
          <Device provider="storage" />
        </div>
        <h2>{storageName()}</h2>
        <p>
          {T(
            "Connect your recorder or insert its memory card. Choose WAV or MP3 files to review.",
            "レコーダーを接続するか、メモリーカードを挿入します。WAV または MP3 ファイルを選択して確認します。",
          )}
        </p>
        {saved && (
          <button className="button primary" disabled={disabled} onClick={() => void open(saved)}>
            {T("Check for new recordings", "新しい録音を確認")} · {saved.name}
          </button>
        )}
        {canFolder && (
          <button
            className={"button" + (!saved ? " primary" : "")}
            disabled={disabled}
            onClick={() => (picker ? void open() : document.getElementById("drive-folder")?.click())}
          >
            <Icon n="folder" />
            {saved ? T("Choose folder again", "フォルダーを再選択") : choose}
          </button>
        )}
        <button
          className={"button" + (!canFolder ? " primary" : "")}
          disabled={disabled}
          onClick={() => document.getElementById("drive-files")?.click()}
        >
          {T("Choose individual files", "ファイルを選択")}
        </button>
        {["folder", "files"].map((k) => (
          <input
            hidden
            key={k}
            type="file"
            multiple
            id={"drive-" + k}
            {...(k === "folder" ? { webkitdirectory: "" } : { accept: ".wav,.mp3" })}
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (files.length) void open(files);
            }}
          />
        ))}
        {problem}
        <Guides />
        {key && saved && (
          <button
            className="link"
            onClick={() =>
              void remember(key)
                .then(() => setSaved(undefined))
                .catch(() => setError(T("Cannot forget folder.", "フォルダーの登録を解除できません。")))
            }
          >
            {T("Forget folder", "フォルダーの登録を解除")}
          </button>
        )}
        {source?.managedBy === "user" && <ConnectionActions source={source} />}
      </div>
    );
  const tabs = [rows, fresh, rows.filter((r) => r.result)];
  const labels = [T("All", "すべて"), T("New", "新規"), T("Imported", "取り込み済み")];
  const issues = {
    format: T("Use PCM WAV or MP3", "PCM WAV または MP3 を使用してください"),
    size: T("Over 4 GiB", "4 GiB 超過"),
    empty: T("Empty file", "空のファイル"),
    removed: T("Drive unavailable", "ドライブを確認してください"),
  };
  const remaining = selected.filter((r) => !r.result);
  return (
    <div
      className="storage-flow"
      id="storage-step"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape" && stage !== "busy" && !(e.target instanceof HTMLSelectElement)) {
          e.stopPropagation();
          back();
        }
      }}
    >
      {stage !== "busy" && (
        <button className="link" onClick={back}>
          <Icon n="left" />
          {stage === "scan"
            ? T("Cancel", "キャンセル")
            : stage === "review"
              ? T("Choose recordings", "録音を選択")
              : storageName()}
        </button>
      )}
      <header>
        <Device provider="storage" />
        <div>
          <h2>
            {stage === "scan"
              ? T("Checking files…", "ファイルを確認中…")
              : stage === "list"
                ? dir?.name || T("Choose recordings", "録音を選択")
                : stage === "review"
                  ? T("Review import", "取り込み内容を確認")
                  : stage === "busy"
                    ? T("Importing…", "取り込み中…")
                    : T("Import results", "取り込み結果")}
          </h2>
          {stage === "list" && (
            <small>
              {T(
                "Dates are estimates. Only selected files will be uploaded.",
                "日付は推定値です。選択したファイルだけを送信します。",
              )}
            </small>
          )}
        </div>
      </header>
      {problem}
      {(stage === "scan" || stage === "busy") && (
        <p role="status">
          <i className="spin" /> {progress}
        </p>
      )}
      {stage === "list" && (
        <>
          <div className="storage-bar">
            <div>
              {tabs.map((list, i) => (
                <button key={i} aria-pressed={i === filter} onClick={() => setFilter(i)}>
                  {labels[i]} {list.length}
                </button>
              ))}
            </div>
            {filter !== 2 && (
              <button
                className="link"
                disabled={!selected.length && !bulk.length}
                onClick={() => setSelected(selected.length ? [] : bulk)}
              >
                {selected.length ? T("Clear selection", "選択を解除") : T("Select new", "新規を選択")}
              </button>
            )}
          </div>
          {!tabs[filter]!.length && (
            <p>
              {rows.length
                ? T("No matching recordings.", "該当する録音はありません。")
                : T(
                    "No recordings found. Choose a folder with PCM WAV or MP3 files.",
                    "録音がありません。PCM WAV または MP3 があるフォルダーを選択してください。",
                  )}
            </p>
          )}
          {fresh.some((r) => r.track) && (
            <small>
              {T(
                "Some files may be separate tracks. Choose one per group. Select new skips these files.",
                "同じ録音の別トラックの可能性があります。各組から 1 件選択してください。新規の一括選択には含まれません。",
              )}
            </small>
          )}
          <div className="storage-rows">
            {tabs[filter]!.map((row) => {
              const { file, info } = row,
                checked = picked.has(row);
              return (
                <div key={ids.get(row)} className={checked ? "storage-selected" : ""}>
                  <label>
                    <input
                      type="checkbox"
                      disabled={!eligible(row)}
                      checked={checked}
                      onChange={() =>
                        setSelected(
                          checked
                            ? selected.filter((r) => r !== row)
                            : [...selected.filter((r) => !row.track || r.track !== row.track), row],
                        )
                      }
                    />
                    <span>
                      <b>{file.name}</b>
                      <small>
                        {new Date(row.date).toLocaleString()} {row.track && " · " + row.track}
                      </small>
                    </span>
                  </label>
                  {"duration" in info && (
                    <button
                      className="link"
                      aria-expanded={preview === row}
                      onClick={() => setPreview(preview === row ? undefined : row)}
                    >
                      {info.peaks && (
                        <svg aria-hidden="true" width="144" height="32" className="drive-wave">
                          <path
                            stroke="currentColor"
                            strokeWidth="2"
                            d={info.peaks
                              .map((v, i) => {
                                const height = Math.max(1, Math.round(Math.sqrt(v / 128) * 15));
                                return "M" + (i * 4 + 2) + " " + (16 - height) + "v" + 2 * height;
                              })
                              .join("")}
                          />
                        </svg>
                      )}
                      {T("Preview", "試聴")} ·{" "}
                      {info.duration ? time(info.duration) : T("Unknown", "時間不明")}
                    </button>
                  )}
                  <small>
                    {row.result
                      ? labels[2]
                      : row.duplicate
                        ? T("Duplicate", "重複")
                        : "problem" in info
                          ? issues[info.problem]
                          : row.track
                            ? T("Choose track", "トラックを選択")
                            : labels[1]}
                  </small>
                  {preview === row && <Preview file={file} />}
                </div>
              );
            })}
          </div>
          <footer>
            {summary}
            <button className="button primary" disabled={!selected.length} onClick={() => move("review")}>
              {T("Review import", "取り込み内容を確認")}
            </button>
          </footer>
        </>
      )}
      {stage === "review" && (
        <>
          {summary}
          {selected.map((row, i) => (
            <label key={i} className="storage-date">
              {row.file.name}
              <input
                type="datetime-local"
                defaultValue={
                  Number.isFinite(row.date)
                    ? new Date(row.date - new Date(row.date).getTimezoneOffset() * 60000)
                        .toISOString()
                        .slice(0, 16)
                    : ""
                }
                onChange={(e) => {
                  row.date = Date.parse(e.target.value);
                  setSelected([...selected]);
                }}
              />
            </label>
          ))}
          <label className="field">
            <span>{T("Spoken language", "話されている言語")}</span>
            <Select value={language} options={languageChoices()} onChange={setLanguage} />
          </label>
          <label className="field">
            <span>{T("Save to", "保存先")}</span>
            <Select
              value={folder}
              onChange={setFolder}
              options={[
                ["", T("Unassigned", "未分類")],
                ...targets.map(
                  ({ f }) =>
                    [
                      f.id,
                      folderPath(folders!, f.id)
                        .map((p) => p.name)
                        .join(" / "),
                    ] as const,
                ),
              ]}
            />
          </label>
          {dir && (
            <label>
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />{" "}
              {T("Remember this folder in this browser", "このブラウザにフォルダーを保存")}
            </label>
          )}
          <p>
            {T(
              "Each file creates one meeting. This saves the recorder and its destination. Workspace or project members may have access. Transcription may cost extra.",
              "ファイルごとに記録を作成し、レコーダーと保存先を登録します。ワークスペースまたはプロジェクトのメンバーが閲覧できる場合があります。文字起こしには料金が発生する場合があります。",
            )}
          </p>
          {(stale || unavailable) && (
            <p role="alert">
              {T(
                "Settings changed. Select your files again.",
                "設定が変更されました。ファイルを選び直してください。",
              )}
            </p>
          )}
          <button
            className="button primary"
            disabled={
              disabled || stale || unavailable || selected.some((r) => !(r.date > 0 && r.date <= Date.now()))
            }
            onClick={() => void run()}
          >
            {T("Import recordings", "録音を取り込む")}
          </button>
        </>
      )}
      {(stage === "results" || stage === "busy") && (
        <>
          {selected.map((row, i) => (
            <div className="storage-date" key={i}>
              {row.file.name}
              {row.result?.id ? (
                <Link className="link" to={"/m/" + row.result.id}>
                  {row.result.status === "existing"
                    ? labels[2]
                    : T("Transcribing · Open meeting", "文字起こし中・記録を開く")}
                </Link>
              ) : row.result ? (
                labels[2]
              ) : row === remaining[0] ? (
                stage === "busy" ? (
                  T("Uploading", "送信中")
                ) : (
                  T("Failed", "失敗")
                )
              ) : (
                T("Queued", "待機中")
              )}
            </div>
          ))}
          {stage === "results" && !!remaining.length && (
            <label className="button recorder-picker">
              {T("Select the remaining files again", "残りのファイルを再選択")}
              <input
                className="sr"
                type="file"
                multiple
                accept=".mp3,.wav"
                onChange={async (e) => {
                  const files = Array.from(e.currentTarget.files ?? []);
                  e.currentTarget.value = "";
                  if (!files.length) return;
                  const signal = control.current!.signal;
                  move("scan");
                  setProgress("");
                  setError("");
                  try {
                    const replacements = await scan(files, undefined, signal, (n) => setProgress(String(n)));
                    if (signal.aborted) return;
                    for (const row of remaining) {
                      const info = row.info;
                      const replacement = replacements.find(
                        (r) => "hash" in info && "hash" in r.info && info.hash === r.info.hash,
                      );
                      if (!replacement) throw new Error();
                      row.file = replacement.file;
                      if (row.record?.audio?.kind === "blob") row.record.audio.blob = replacement.file;
                    }
                  } catch {
                    if (signal.aborted) return;
                    setError(
                      T(
                        "Select all remaining files with the original contents.",
                        "残りのファイルをすべて選択してください。元の内容と一致する必要があります。",
                      ),
                    );
                  }
                  move("results");
                }}
              />
            </label>
          )}
          {stage === "results" && (
            <footer>
              <button className="button" onClick={reset}>
                {T("Done", "完了")}
              </button>
              {!!remaining.length && !stale && (
                <button className="button primary" onClick={() => void run()}>
                  {T("Retry remaining files", "残りを再試行")}
                </button>
              )}
            </footer>
          )}
        </>
      )}
    </div>
  );
}
