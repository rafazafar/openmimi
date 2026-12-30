import { useRef, useState } from "react";
import { Icon } from "@iconify/react/offline";
import camera from "@iconify-icons/solar/camera-add-linear";
import workspace from "@iconify-icons/solar/buildings-2-linear";
import edit from "@iconify-icons/solar/pen-2-linear";
import signout from "@iconify-icons/solar/logout-2-linear";
import sun from "@iconify-icons/solar/sun-2-linear";
import moon from "@iconify-icons/solar/moon-linear";
import monitor from "@iconify-icons/solar/monitor-linear";
import check from "@iconify-icons/solar/check-circle-bold";
import globe from "@iconify-icons/solar/globe-linear";
import clock from "@iconify-icons/solar/clock-circle-linear";
import shield from "@iconify-icons/solar/shield-check-linear";
import { accountApi } from "./api/account";
import { pictureOf, squarePicture } from "./people";
import { type Prefs, setPref, T, usePrefs } from "./prefs";
import { useApp } from "./store";
import { Select } from "./ui";

/** Account and workspace edits use different endpoints and the same keyboard behaviour. */
export function Identity({ space = false }: { space?: boolean }) {
  const { session, refresh, attempt } = useApp(),
    me = !space && session.accounts ? session.me : null,
    team = session.workspace,
    editable = space ? session.admin && !!team : !!me,
    name = me?.name ?? team?.name ?? "OpenMimi",
    picture = me ? pictureOf(me) : team?.logo ? `/api/workspace/logo?v=${team.logo}` : null,
    [broken, setBroken] = useState<string | null>(null),
    [draft, setDraft] = useState<string | null>(null),
    [saving, setSaving] = useState(false),
    [uploading, setUploading] = useState(false),
    trigger = useRef<HTMLButtonElement>(null);
  const hint = space
    ? T("Workspace name and logo", "ワークスペース名とロゴ")
    : me
      ? me.email
      : T("Shared workspace", "共有ワークスペース");
  const updatePhoto = async (file: File | null) => {
    if (!editable || uploading) return;
    setUploading(true);
    await attempt(
      async () => {
        const image = file ? await squarePicture(file) : null;
        if (space) await accountApi.setLogo(image);
        else await accountApi.setPicture(image);
        setBroken(null);
        await refresh();
      },
      file ? T("Image saved.", "画像を保存しました。") : T("Image removed.", "画像を削除しました。"),
    );
    setUploading(false);
  };
  function closeEditor() {
    setDraft(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  const saveName = async () => {
    const next = draft?.trim();
    if (!editable || saving || !next) return;
    if (next === name) return closeEditor();
    setSaving(true);
    const saved = await attempt(
      async () => {
        if (space) await accountApi.changeWorkspace({ name: next });
        else await accountApi.changeMe({ name: next });
        await refresh();
      },
      T("Name saved.", "名前を保存しました。"),
    );
    setSaving(false);
    if (saved) closeEditor();
  };
  const upload = space ? T("Upload logo", "ロゴをアップロード") : T("Upload picture", "画像をアップロード");
  const image =
    picture && picture !== broken ? (
      <img src={picture} alt="" onError={() => setBroken(picture)} />
    ) : (
      <Icon icon={space || !editable ? workspace : camera} width={27} />
    );
  return (
    <div className={`settings-identity${space ? " organization" : ""}`}>
      {editable ? (
        <label className="settings-photo" title={upload} aria-busy={uploading}>
          {uploading ? <span className="spin" /> : image}
          {!uploading && (picture || space) && (
            <i>
              <Icon icon={camera} width={14} />
            </i>
          )}
          <input
            type="file"
            accept="image/*"
            aria-label={upload}
            disabled={uploading}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void updatePhoto(file);
            }}
          />
        </label>
      ) : (
        <div className="settings-photo">{image}</div>
      )}
      {draft === null ? (
        <>
          <div className="settings-name">
            <strong>{name}</strong>
            {hint && <span>{hint}</span>}
          </div>
          {editable && (
            <button
              type="button"
              className="button edit-identity"
              ref={trigger}
              aria-label={T("Edit name", "名前を編集")}
              onClick={() => setDraft(name)}
            >
              <Icon icon={edit} width={16} />
              <span>{T("Edit name", "名前を編集")}</span>
            </button>
          )}
        </>
      ) : (
        <form
          className="identity-editor"
          aria-busy={saving}
          onSubmit={(event) => {
            event.preventDefault();
            void saveName();
          }}
        >
          <input
            autoFocus
            aria-label={space ? T("Workspace name", "ワークスペース名") : T("User name", "ユーザー名")}
            value={draft}
            maxLength={60}
            readOnly={saving}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (!saving && !event.nativeEvent.isComposing && event.key === "Escape") closeEditor();
            }}
          />
          <button type="button" className="button" disabled={saving} onClick={closeEditor}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={saving || !draft.trim()}>
            {T("Save", "保存")}
          </button>
        </form>
      )}
      {editable && picture && (
        <button
          className="remove-photo"
          type="button"
          disabled={uploading}
          onClick={() => void updatePhoto(null)}
        >
          {space ? T("Remove logo", "ロゴを削除") : T("Remove picture", "画像を削除")}
        </button>
      )}
    </div>
  );
}

// Both halves of the device preview use the same miniature of the recordings list.
function Preview({ dark }: { dark: boolean }) {
  return (
    <span className={dark ? "theme-dark" : "theme-light"}>
      <span className="sample-window">
        <span className="sample-rail">
          <img src="/p/assets/icon.svg" alt="" />
          <i />
          <i />
          <i />
        </span>
        <span className="sample-records">
          <i />
          <i />
          <i />
        </span>
      </span>
    </span>
  );
}

function Appearance() {
  const { theme } = usePrefs();
  const themes = [
    ["light", T("Light", "ライト"), sun],
    ["dark", T("Dark", "ダーク"), moon],
    ["device", T("System", "自動"), monitor],
  ] as const;
  return (
    <fieldset className="appearance">
      <legend>{T("Appearance", "外観")}</legend>
      <div className="theme-choices">
        {themes.map(([value, caption, icon]) => (
          <label key={value}>
            <input
              type="radio"
              name="appearance"
              value={value}
              checked={theme === value}
              onChange={() => setPref({ theme: value })}
            />
            <span aria-hidden="true" className="theme-sample">
              {value !== "dark" && <Preview dark={false} />}
              {value !== "light" && <Preview dark />}
            </span>
            <span className="theme-label">
              <Icon icon={icon} width={17} />
              {caption}
              {theme === value && <Icon icon={check} width={18} />}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Account() {
  const { session, busy, signOut } = useApp();
  const { lang } = usePrefs();
  return (
    <>
      <Identity />
      <Appearance />
      <div className="profile-lines">
        <div className="row">
          <div>
            <Icon icon={globe} width={20} />
            <b>{T("Display language", "表示言語")}</b>
          </div>
          <Select<Prefs["lang"]>
            aria-label={T("Display language", "表示言語")}
            value={lang}
            options={[
              ["en", "English"],
              ["ja", "日本語"],
            ]}
            onChange={(lang) => setPref({ lang })}
          />
        </div>
        <div className="row">
          <div>
            <Icon icon={clock} width={20} />
            <b>{T("Time zone", "タイムゾーン")}</b>
          </div>
          <span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
        </div>
      </div>
      <h2>{T("Sign-in", "サインイン")}</h2>
      <div className="row sign-in-row">
        <div>
          <Icon icon={shield} width={21} />
          <b>{session.access ? "Cloudflare Access" : T("Shared password", "共有パスワード")}</b>
          <small>
            {session.access
              ? T("Your sign-in provider manages your password.", "パスワードはサインイン先で管理します。")
              : T(
                  "Anyone with the password can read, edit and delete all recordings.",
                  "パスワードを知っている人は、すべての記録を閲覧、編集、削除できます。",
                )}
          </small>
          {!session.access && (
            <small>
              {T(
                "To change it, run this command on the server.",
                "変更するには、サーバーで次のコマンドを実行してください。",
              )}{" "}
              <code>npx wrangler secret put APP_PASSWORD</code>
            </small>
          )}
          {busy && (
            <small>
              {T(
                "Finish the recording or upload before you sign out.",
                "録音またはアップロードの完了後にサインアウトできます。",
              )}
            </small>
          )}
        </div>
        <button type="button" className="button" disabled={busy} onClick={signOut}>
          <Icon icon={signout} width={17} />
          {T("Sign out", "サインアウト")}
        </button>
      </div>
    </>
  );
}
