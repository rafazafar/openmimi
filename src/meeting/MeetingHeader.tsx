import { useState } from "react";
import { exportMeeting, exportMinutes } from "../../shared/transcript";
import { meetingsApi } from "../api/meetings";
import { reportsApi } from "../api/reports";
import { sharingApi } from "../api/sharing";
import { Confirm } from "../Confirm";
import { exportItems, mediaItem, shareItem } from "../library/Menus";
import { save } from "../download";
import { useLibraryActions } from "../library/useLibraryActions";
import { AttachmentsDialog } from "../Notes";
import { length, spokenName, T, usePrefs, when, words } from "../prefs";
import { NavigationDrawer } from "../Shell";
import { useApp } from "../store";
import { withTranslation } from "../Translate";
import { FileIcon, Icon, IconButton, Link, Menu, type MenuItem, SharedTag, Star } from "../ui";
import { type PanelProps, PANELS } from "./MeetingPanels";
import type { MeetingState } from "./useMeeting";

function Title({ name, onSave }: { name: string; onSave: (t: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const store = async () => {
    const t = draft?.trim();
    if (t && t !== name) await onSave(t);
    setDraft(null);
  };
  if (draft === null)
    return (
      <h1>
        <button type="button" title={T("Rename", "名前を変更")} onClick={() => setDraft(name)}>
          {name}
        </button>
      </h1>
    );
  return (
    <input
      className="title-input"
      aria-label={T("Title", "タイトル")}
      autoFocus
      maxLength={200}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void store()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

export function MeetingHeader({
  meeting,
  wide,
  compactTools,
  side,
  setSide,
  finding,
  onFind,
  again,
}: PanelProps & {
  meeting: MeetingState;
  wide: boolean;
  compactTools: boolean;
  finding: boolean;
  onFind: (open: boolean) => void;
  again: () => void;
}) {
  const { folders, show, say } = useApp();
  const { lang } = usePrefs();
  const actions = useLibraryActions();
  const [nav, setNav] = useState(false);
  const { id, name, m, path, edits, change, hasText, settled, canTranscribe, translation, kept, load } =
    meeting;
  const beside = side === "minutes",
    deleteHint = m?.bot
      ? T("Stop the meeting bot first.", "先に会議ボットを停止してください。")
      : m?.status === "uploading"
        ? T("Wait for the upload to finish.", "アップロードの完了を待ってください。")
        : undefined;
  const fromKnowledge = new URLSearchParams(location.search),
    knowledgeProject = folders?.find((folder) => folder.root && folder.id === fromKnowledge.get("knowledge")),
    knowledgeEntry = fromKnowledge.get("entry");
  const find = () => onFind(true);
  const attach = () => {
    if (m) show(<AttachmentsDialog id={id} name={m.name} edits={edits} onChange={() => void load()} />);
  };
  const asShown = () => withTranslation(m!, translation.shown);
  const copyExport = (text: string, confirmation: string) =>
    void navigator.clipboard.writeText(text).then(
      () => {
        reportsApi.exported(id, "copy");
        say(confirmation);
      },
      () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true),
    );
  const copy = () =>
    copyExport(
      exportMeeting(asShown(), "md", words()),
      T("Transcript and minutes copied.", "文字起こしと議事録をコピーしました。"),
    );
  const copyMinutes = () =>
    copyExport(exportMinutes(asShown(), location.origin), T("Minutes copied.", "議事録をコピーしました。"));
  const mergeAll = () =>
    show(
      <Confirm
        title={T("Merge lines by the same speaker?", "同じ話者の行を結合しますか？")}
        action={T("Merge", "結合")}
        plain
        onYes={() =>
          void change(
            meetingsApi
              .merge(id)
              .then((n) =>
                say(
                  n
                    ? T(`Merged ${n} ${n === 1 ? "line" : "lines"}.`, `${n}行を結合しました。`)
                    : T("There was nothing to merge.", "結合できる行はありませんでした。"),
                ),
              ),
          )
        }
      >
        {T(
          "Neighboring lines by one speaker become a single line. To split them again you would have to re-transcribe.",
          "続けて話した同じ話者の行が1行になります。元に戻すには再度文字起こしが必要です。",
        )}
      </Confirm>,
    );
  const downloads: MenuItem[] =
    m && (hasText || m.summary || kept)
      ? [
          ...(hasText || m.summary
            ? exportItems((f) => {
                save(m.name, f, exportMeeting(asShown(), f, words()));
                reportsApi.exported(id, f);
              }, m)
            : []),
          kept && mediaItem(m),
        ]
      : [];
  return (
    <>
      {nav && <NavigationDrawer close={() => setNav(false)} />}
      <header>
        <IconButton
          icon="menu"
          label={T("Menu", "メニュー")}
          aria-expanded={nav}
          aria-haspopup="dialog"
          onClick={() => setNav(!nav)}
        />
        <div className="about">
          <p className="crumbs">
            <Icon n="project" size={14} />
            <Link to="/records">{T("Projects", "プロジェクト")}</Link>
            {path.map((f) => (
              <span key={f.id}>
                <Icon n="right" size={12} />
                <Link to={`/folders/${f.id}`}>{f.name}</Link>
              </span>
            ))}
          </p>
          {knowledgeProject && knowledgeEntry && (
            <Link
              className="link knowledge-return"
              to={`/folders/${encodeURIComponent(knowledgeProject.id)}/knowledge#${new URLSearchParams({ entry: knowledgeEntry })}`}
            >
              {T("Back to project knowledge", "プロジェクトのナレッジに戻る")}
            </Link>
          )}
          <div className="title">
            {m && edits ? (
              <Title name={m.name} onSave={(t) => change(meetingsApi.rename(id, t))} />
            ) : (
              <h1>{name}</h1>
            )}
            {m && (
              <p className="meta">
                {compactTools ? (
                  <time dateTime={new Date(m.createdAt).toISOString()} title={when(m.createdAt)}>
                    {new Date(m.createdAt).toLocaleDateString(lang, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </time>
                ) : (
                  <>
                    <FileIcon type={m.contentType} />
                    <span>{when(m.createdAt)}</span>
                    {m.duration !== null && <span>{length(m.duration)}</span>}
                    {wide && <span>{spokenName(m.language)}</span>}
                  </>
                )}
              </p>
            )}
            {m?.isPublic && <SharedTag />}
          </div>
        </div>
        {m && (
          <div className="toolbar" role="toolbar" aria-label={T("Record actions", "記録の操作")}>
            <IconButton
              icon="panel"
              label={
                beside
                  ? T("Show minutes in a tab", "議事録をタブで表示")
                  : T("Show minutes on the side", "議事録を横に表示")
              }
              aria-pressed={beside}
              className="wide-only"
              onClick={() => setSide(beside ? null : "minutes")}
            />
            <Star
              on={m.starred}
              className="wide-only"
              onChange={(on) => void change(sharingApi.star("meetings", id, on))}
            />
            <button
              type="button"
              className="button wide-only"
              onClick={(e) => actions.share("meetings", m, e.currentTarget)}
            >
              <Icon n="share" />
              {T("Share", "共有")}
            </button>
            <button
              type="button"
              className="button wide-only roomy"
              title={T("Find & replace", "検索と置換")}
              disabled={!hasText}
              aria-expanded={finding}
              onClick={() => onFind(!finding)}
            >
              <Icon n="replace" />
              <span>{T("Find & replace", "検索と置換")}</span>
            </button>
            <span className="badged wide-only">
              <IconButton icon="clip" label={T("Attachments", "添付ファイル")} onClick={attach} />
              {m.notes.attachments.length > 0 && <i>{m.notes.attachments.length}</i>}
            </span>
            {!compactTools && downloads.length > 0 && (
              <Menu label={T("Download", "ダウンロード")} items={downloads}>
                <IconButton icon="download" label={T("Download", "ダウンロード")} />
              </Menu>
            )}
            {edits && !compactTools && (
              <IconButton
                icon="folderMove"
                label={T("Move to project or folder", "プロジェクト・フォルダに移動")}
                onClick={() => actions.askMove([m])}
              />
            )}
            <Menu
              label={T("More", "その他")}
              footer={
                edits && {
                  label: T("Delete recording", "録音を削除"),
                  icon: "trash",
                  danger: true,
                  hint: deleteHint,
                  why: deleteHint,
                  run: deleteHint ? undefined : () => actions.remove([m]),
                }
              }
              items={[
                edits && { label: T("Rename", "名前を変更"), icon: "edit", run: () => actions.rename(m) },
                edits && { label: T("Move", "移動"), icon: "folderMove", run: () => actions.askMove([m]) },
                {
                  label: m.starred ? T("Remove star", "スターを外す") : T("Star", "スターを付ける"),
                  icon: "star",
                  run: () => void change(sharingApi.star("meetings", id, !m.starred)),
                },
                ...(compactTools && downloads.length
                  ? [null, { head: T("Download", "ダウンロード") }, ...downloads, null]
                  : []),
                ...PANELS().map(([k, icon, label]): MenuItem => ({ label, icon, run: () => setSide(k) })),
                null,
                m.link !== null && {
                  label: T("Open the original", "元のページを開く"),
                  icon: "link",
                  run: () => window.open(m.link!, "_blank", "noopener,noreferrer"),
                },
                !!m.summary && { label: T("Copy minutes", "議事録をコピー"), icon: "copy", run: copyMinutes },
                hasText && { label: T("Copy all", "すべてコピー"), icon: "copy", run: copy },
                canTranscribe && {
                  label: T("Re-transcribe", "再度文字起こし"),
                  icon: "redo",
                  run: again,
                },
                null,
                shareItem(actions, "meetings", m),
                hasText && { label: T("Find & replace", "検索と置換"), icon: "replace", run: find },
                {
                  label: T("Attachments", "添付ファイル"),
                  icon: "clip",
                  hint: m.notes.attachments.length ? String(m.notes.attachments.length) : undefined,
                  run: attach,
                },
                hasText &&
                  settled && {
                    label: T("Merge lines by the same speaker", "同じ話者の行を結合"),
                    icon: "merge",
                    run: mergeAll,
                  },
              ]}
            >
              <IconButton icon="more" label={T("More", "その他")} />
            </Menu>
          </div>
        )}
      </header>
    </>
  );
}
