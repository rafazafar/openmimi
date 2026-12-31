import { useState } from "react";
import { MAX_SIZE } from "../../shared/uploads";
import { size, T, usePrefs } from "../prefs";
import { useApp } from "../store";
import { Dialog, Icon } from "../ui";
import { usePlace } from "./usePlace";
import { InlineError } from "../AsyncState";

export function UploadDialog({
  file: first = null,
  folder = null,
}: {
  file?: File | null;
  folder?: string | null;
}) {
  const { show, send } = useApp(),
    { spoken } = usePrefs(),
    { place, validPlace, fields } = usePlace(spoken, folder),
    [file, setFile] = useState(first),
    [over, setOver] = useState(false);
  const problem =
    file &&
    (file.size > MAX_SIZE
      ? T("This file is larger than 4 GB.", "ファイルが4 GBを超えています。")
      : !file.size
        ? T("This file is empty.", "ファイルが空です。")
        : "");
  return (
    <Dialog
      title={T("Upload & transcribe", "アップロードして文字起こし")}
      wide
      onClose={() => show(null)}
      onSubmit={() => {
        if (file && !problem && validPlace) {
          show(null);
          void send(file, place);
        }
      }}
      submit={{
        label: T("Transcribe", "文字起こしを開始"),
        disabled: !file || Boolean(problem) || !validPlace,
      }}
    >
      <label
        className={`dropzone ${over ? "over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) setFile(f);
        }}
      >
        <Icon n="cloud" size={34} />
        {file ? (
          <>
            <b>{file.name}</b>
            <small>{size(file.size)}</small>
            <span className="link">{T("Choose another file", "別のファイルを選ぶ")}</span>
          </>
        ) : (
          <>
            <span>
              {T("Drag & drop a file here or ", "ファイルをここにドロップ、または")}
              <span className="link">{T("Browse", "ファイルを選択")}</span>
            </span>
            <small>{T("Audio or video, up to 4 GB", "音声または動画、4 GBまで")}</small>
          </>
        )}
        <input
          type="file"
          accept="audio/*,video/*,.m4a,.opus,.flac"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) setFile(f);
          }}
        />
      </label>
      <InlineError text={problem} />
      {fields}
    </Dialog>
  );
}
