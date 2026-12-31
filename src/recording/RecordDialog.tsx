import { useState } from "react";
import { T } from "../prefs";
import { canShareSound } from "../recorder";
import { RecorderPromo } from "../recorders/RecorderPromo";
import { type Place, useApp } from "../store";
import { Dialog, Icon } from "../ui";
import { useRecordingSetup } from "./usePlace";
import { InlineError } from "../AsyncState";

type Sound = "mic" | "both" | "tab";
/** `event` is the calendar event being recorded, whose title the record takes. */
export function RecordDialog({
  folder = null,
  sound = "mic",
  event,
}: {
  folder?: string | null;
  sound?: Sound;
  event?: Place["event"];
}) {
  const { show, session } = useApp(),
    [picture, setPicture] = useState(session.workspace?.recordVideo ?? false),
    [from, setFrom] = useState<Sound>(sound);
  const { fields, starting, disabled, problem, begin } = useRecordingSetup(folder);
  const ways: [Sound, string, string][] = [
    ["mic", T("Microphone", "マイク"), T("For a meeting in the room", "対面の会議に")],
  ];
  if (canShareSound)
    ways.push(
      [
        "both",
        T("Microphone and browser tab", "マイクとブラウザのタブ"),
        T("For an online call", "オンライン会議に"),
      ],
      ["tab", T("Browser tab only", "ブラウザのタブのみ"), T("For a webinar or video", "ウェビナーや動画に")],
    );
  return (
    <Dialog
      title={sound === "mic" ? T("Instant record", "すぐに録音") : T("Record tab audio", "タブの音声を録音")}
      dismissible={!starting}
      onClose={() => show(null)}
      onSubmit={() =>
        begin({
          mic: from !== "tab",
          tab: from !== "mic",
          picture: picture && from !== "mic",
          camera: false,
          screen: false,
          event,
        })
      }
      submit={{ label: T("Start recording", "録音を開始"), disabled }}
    >
      {event && (
        <p className="for-event">
          <Icon n="calendar" />
          {event.title}
        </p>
      )}
      <fieldset className="ways" disabled={starting}>
        <legend>{T("Audio source", "録音する音声")}</legend>
        {ways.map(([k, title, hint]) => (
          <label key={k}>
            <input type="radio" name="sound" checked={from === k} onChange={() => setFrom(k)} />
            <span>
              {title}
              <small>{hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {from !== "mic" && (
        <p className="hint">
          {T(
            "Next, choose the tab with the call and turn on “Also share tab audio”. Wear headphones so voices are not recorded twice.",
            "次の画面で会議のタブを選び、「タブの音声も共有する」をオンにしてください。声が二重に録音されないよう、イヤホンをお使いください。",
          )}
        </p>
      )}
      {from !== "mic" && (
        <label className="check">
          <input
            type="checkbox"
            checked={picture}
            disabled={starting}
            onChange={(e) => setPicture(e.target.checked)}
          />
          <span>
            {T("Record video too", "映像も録画する")}
            <small>
              {T(
                "Films the tab you choose. Takes about 700 MB an hour.",
                "選んだタブの映像を保存します。1時間あたり約700 MBです。",
              )}
            </small>
          </span>
        </label>
      )}
      {fields}
      <InlineError text={problem} />
      <p className="hint">
        {T(
          "Tell everyone in the meeting that you are recording. The transcript appears after you finish.",
          "録音することを参加者全員に伝えてください。文字起こしは録音の終了後に表示されます。",
        )}
      </p>
      {!starting && <RecorderPromo onOpen={() => show(null)} />}
    </Dialog>
  );
}
