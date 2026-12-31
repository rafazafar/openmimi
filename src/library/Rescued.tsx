import { Confirm } from "../Confirm";
import { T, when } from "../prefs";
import { useApp } from "../store";
import { Icon } from "../ui";

export function Rescued() {
  const { rescued, busy, sendSaved, dropSaved, show } = useApp();
  if (busy) return null;
  return rescued.map((r) => (
    <div className="notice" key={r.id}>
      <Icon n="mic" />
      <p>
        {T(
          `The recording you started ${when(r.startedAt)} was never uploaded.`,
          `${when(r.startedAt)} に開始した録音がアップロードされていません。`,
        )}
      </p>
      <button className="button primary" onClick={() => void sendSaved(r)}>
        {T("Upload", "アップロード")}
      </button>
      <button
        className="button plain danger"
        onClick={() =>
          show(
            <Confirm
              title={T("Delete this recording?", "この録音を削除しますか？")}
              action={T("Delete", "削除")}
              onYes={() => dropSaved(r)}
            >
              {T("This cannot be undone.", "元に戻すことはできません。")}
            </Confirm>,
          )
        }
      >
        {T("Delete", "削除")}
      </button>
    </div>
  ));
}
