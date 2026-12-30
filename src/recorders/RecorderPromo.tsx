import { setPref, T, usePrefs } from "../prefs";
import { Icon, IconButton, Link } from "../ui";
import { Devices } from "./icons";
import { showPromo } from "./families";
import { useCatalog } from "./useCatalog";
const heading = () => T("Bring the recorder you already own", "お使いのレコーダーを\u200bそのまま活用");
export function RecorderPromo({
  placement = "notice",
  onOpen,
}: {
  placement?: "notice" | "sidebar" | "shortcut";
  onOpen?: () => void;
}) {
  const { recorderPromoDismissed } = usePrefs(),
    data = useCatalog(!recorderPromoDismissed)?.data;
  if (!showPromo(recorderPromoDismissed, data)) return null;
  const dismiss = (
    <IconButton
      icon="x"
      size={16}
      label={T("Dismiss recorder suggestion", "レコーダーの案内を閉じる")}
      onClick={() => setPref({ recorderPromoDismissed: true })}
    />
  );
  const action = T("View recorders", "レコーダーを見る");
  if (placement === "sidebar")
    return (
      <section className="recorder-card">
        <Link to="/recorders">
          <h2>{T("Use a voice recorder?", "録音を取り込む")}</h2>
          <p>
            {T(
              "Import audio from a USB recorder, SD card, Plaud, Doway or Comu.",
              "ICレコーダー、SDカード、Plaud、Doway、Comu の音声を取り込めます。",
            )}
          </p>
          <span className="link">
            {action}
            <Icon n="right" size={14} />
          </span>
        </Link>
        {dismiss}
      </section>
    );
  if (placement === "shortcut")
    return (
      <div className="recorder-shortcut">
        <Link to="/recorders" className="way blue">
          <Icon n="wave" size={20} />
          <span>{T("Recorders", "レコーダー")}</span>
        </Link>
        {dismiss}
      </div>
    );
  return (
    <div className="notice recorder-promo">
      <Devices />
      <p>
        <b>{heading()}</b>{" "}
        <Link className="link" to="/recorders" onClick={onOpen}>
          {action} →
        </Link>
      </p>
      {dismiss}
    </div>
  );
}
