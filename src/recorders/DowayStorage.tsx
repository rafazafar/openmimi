import { Confirm } from "../Confirm";
import { T } from "../prefs";
import { useApp } from "../store";
import { Icon } from "../ui";
import { bytesLabel } from "./dowayMessages";

export function RecorderSpace({ free, bytes }: { free?: number; bytes?: number }) {
  if (free == null && bytes == null) return null;
  const recorded = bytesLabel(bytes ?? 0);
  const usage = bytes == null ? undefined : T(`${recorded} in recordings`, `録音の合計 ${recorded}`);
  const percent =
    free == null
      ? ""
      : free > 0 && free < 0.01
        ? "<1%"
        : free > 0.99 && free < 1
          ? ">99%"
          : Math.round(free * 100) + "%";
  return (
    <span className="doway-space" title={usage} data-low={free != null && free < 0.1}>
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M2 14 5.4 5.3A2 2 0 0 1 7.3 4h9.4a2 2 0 0 1 1.9 1.3L22 14" />
        <rect x="2" y="12" width="20" height="8" rx="2.5" />
        <path d="M6 16h.1M10 16h.1" />
      </svg>
      {percent ? T(`${percent} free`, `空き ${percent}`) : T(`${recorded} recorded`, `録音 ${recorded}`)}
    </span>
  );
}

export function DeleteAfterImport({
  on,
  disabled,
  toggle,
}: {
  on: boolean;
  disabled: boolean;
  toggle(): void;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="doway-auto"
      aria-checked={on}
      disabled={disabled}
      onClick={toggle}
    >
      <span className="toggle live-switch" aria-hidden="true" />
      {T("Delete after import", "取り込み後に削除")}
    </button>
  );
}

export function FreeSpace({
  count,
  bytes,
  disabled,
  confirm,
}: {
  count: number;
  bytes: number;
  disabled: boolean;
  confirm(): void;
}) {
  const { show } = useApp();
  const size = bytesLabel(bytes);
  function review() {
    show(
      <Confirm
        title={T(
          `Delete ${count === 1 ? "1 recording" : count + " recordings"} from X Note?`,
          `X Note の録音 ${count} 件を削除しますか？`,
        )}
        action={T("Delete from X Note", "X Note から削除")}
        onYes={confirm}
      >
        {T(
          `Free up ${size}. OpenMimi will permanently delete only files that match your saved audio. Your meetings and audio stay in OpenMimi.`,
          `空き容量が ${size} 増えます。保存した音声と一致するファイルだけを完全に削除します。OpenMimi の記録と音声は残ります。`,
        )}
      </Confirm>,
    );
  }
  return (
    <button type="button" className="button doway-free" disabled={!count || disabled} onClick={review}>
      <Icon n="trash" size={16} />
      {T("Free up space", "空き容量を増やす")}
    </button>
  );
}
