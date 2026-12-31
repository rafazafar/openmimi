import type { DowayInfo } from "../../shared/recorders/providers/doway/adapter";
import { DOWAY, type DowayFile } from "../../shared/recorders/protocols/doway";
import { T } from "../prefs";
import type { Destinations } from "../projectChoices";
import { bytesLabel } from "./dowayMessages";
import { DeleteAfterImport, FreeSpace, RecorderSpace } from "./DowayStorage";
import { fileKey, type Imported } from "./dowaySource";
import { LibraryHeader, RecordingLibrary } from "./RecordingLibrary";
import { type Transfer, useDowayQueue } from "./useDowayQueue";

type Heading = {
  recorder: string;
  info: DowayInfo;
  refreshing: boolean;
  refresh(): void;
  close(): void;
};
type Props = Heading &
  Transfer & {
    items: DowayFile[];
    history?: Imported;
    error: string;
    projects: Destinations;
    defaultProject: string;
    disabled: boolean;
  };
export function BluetoothIcon() {
  return (
    <svg
      className="icon"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="m5.5 6 12 12-5.5 4V2l5.5 4-12 12" />
    </svg>
  );
}

function DeviceStatus({ info, recorded }: { info: DowayInfo; recorded?: number }) {
  const battery = info.battery;
  return (
    <>
      <RecorderSpace free={info.free} bytes={recorded} />
      <span className="doway-battery">
        {battery !== undefined && (
          <>
            <span className="sr">{T("Battery", "電池残量")} </span>
            <svg width="24" height="14" viewBox="0 0 24 14" aria-hidden="true">
              <rect
                x="1"
                y="1"
                width="19.5"
                height="12"
                rx="3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <rect x="22" y="5" width="1.5" height="4" rx=".7" fill="currentColor" />
              <rect
                x="3"
                y="3"
                width={(15.5 * battery) / 100}
                height="8"
                rx="1.4"
                fill={battery <= 15 ? "var(--red)" : "var(--green)"}
              />
            </svg>
            {battery}%
          </>
        )}
      </span>
    </>
  );
}
export function RecorderHeader({ info, ...props }: Heading & { busy: boolean }) {
  return (
    <LibraryHeader provider="doway" {...props}>
      <DeviceStatus info={info} />
    </LibraryHeader>
  );
}
const totalBytes = (items: DowayFile[]) => items.reduce((sum, f) => sum + f.size, 0);
function timeOf(f: DowayFile) {
  return f.externalId.slice(8).replace(/(..)(..)(..)/, "$1:$2:$3");
}
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const day = (file: DowayFile) =>
  T(dateFormat.format(file.createdAt), file.externalId.slice(0, 8).replace(/(....)(..)(..)/, "$1/$2/$3"));

export function DowayList(props: Props) {
  const { info, items, history } = props;
  const { start, failure, progress, ...queue } = useDowayQueue(props);
  const stage =
    progress?.stage === "deleting"
      ? T("Deleting", "削除中")
      : progress?.stage === "verifying" || progress?.stage === "checking"
        ? T("Verifying", "照合中")
        : progress?.stage === "saving"
          ? T("Saving", "保存中")
          : progress?.retries
            ? progress.fraction
              ? T("Resuming", "再開中")
              : T("Reconnecting", "再接続中")
            : T("Downloading", "受信中");
  const stopLabel =
    progress?.stage === "deleting"
      ? undefined
      : progress?.stage !== "saving"
        ? T("Cancel", "キャンセル")
        : progress.cleanup
          ? T("Stop after saving", "保存後に停止")
          : progress.number < progress.total
            ? T("Stop after this file", "この録音の後で停止")
            : undefined;
  return (
    <RecordingLibrary<DowayFile>
      provider="doway"
      className="doway"
      recorder={props.recorder}
      close={props.close}
      refresh={props.refresh}
      refreshing={props.refreshing}
      disabled={props.disabled}
      error={props.error}
      items={items}
      history={history}
      projects={props.projects}
      defaultProject={props.defaultProject}
      preselectSingle
      fileKey={fileKey}
      blocked={(file) =>
        !file.size
          ? T("Not ready", "準備中")
          : file.size > DOWAY.limit
            ? T("Over 256 MiB", "256 MiB 超")
            : undefined
      }
      describe={(file) => ({
        primary: timeOf(file),
        secondary: day(file),
        title: day(file) + " " + timeOf(file),
        value: bytesLabel(file.size),
      })}
      column={T("Size", "サイズ")}
      total={(files) => bytesLabel(totalBytes(files))}
      {...queue}
      progress={
        progress && {
          ...progress,
          label: stage,
          stopLabel,
          fraction:
            progress.stage === "verifying" || progress.stage === "deleting" ? undefined : progress.fraction,
        }
      }
      failure={
        failure && {
          key: failure.key,
          message: failure.message,
          pending: !!failure.record,
          retry: failure.reconnect
            ? { icon: <BluetoothIcon />, label: T("Reconnect & import", "再接続して取り込む") }
            : undefined,
        }
      }
      onImport={(files, project, cleanup) => void start(files, { project, cleanup })}
      restored={(key, meeting) => props.imported(key, meeting.id, meeting.folderId ?? "", false)}
      cleanup={
        info.cleanup
          ? {
              option: (on, disabled, toggle) => (
                <DeleteAfterImport on={on} disabled={disabled} toggle={toggle} />
              ),
              action: (files, disabled) => (
                <FreeSpace
                  count={files.length}
                  bytes={totalBytes(files)}
                  disabled={disabled}
                  confirm={() => history && void start(files, { history })}
                />
              ),
              notice: T(
                "Verified recordings will be deleted from X Note.",
                "照合した録音を X Note から削除します。",
              ),
            }
          : undefined
      }
    >
      <DeviceStatus info={info} recorded={totalBytes(items)} />
    </RecordingLibrary>
  );
}
