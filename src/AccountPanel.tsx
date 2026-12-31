import type { KeyboardEvent } from "react";
import { Icon } from "@iconify/react/offline";
import right from "@iconify-icons/solar/alt-arrow-right-linear";
import bot from "@iconify-icons/solar/bot-linear";
import building from "@iconify-icons/solar/buildings-2-linear";
import check from "@iconify-icons/solar/check-linear";
import closeIcon from "@iconify-icons/solar/close-linear";
import download from "@iconify-icons/solar/download-linear";
import globe from "@iconify-icons/solar/global-linear";
import logout from "@iconify-icons/solar/logout-2-linear";
import settings from "@iconify-icons/solar/settings-linear";
import sound from "@iconify-icons/solar/soundwave-linear";
import { useInstall } from "./install";
import { pictureOf } from "./people";
import { setPref, spokenName, T, usePrefs } from "./prefs";
import { QuickPanel } from "./QuickPanel";
import { useApp } from "./store";
import { go } from "./ui";

function navigate(e: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(".account-action:enabled, input:checked")];
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? items.length - 1
        : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  e.preventDefault();
  items[next]?.focus();
}

export function AccountPanel({ anchor, close }: { anchor: HTMLButtonElement; close(): void }) {
  const { session, busy, signOut } = useApp();
  const me = session.accounts ? session.me : null;
  const picture = me && pictureOf(me);
  const install = useInstall();
  const prefs = usePrefs();
  const action = (icon: typeof settings, label: string, run?: () => void, hint?: string) => (
    <button
      type="button"
      className="account-action"
      disabled={!run}
      onClick={() => {
        close();
        run?.();
      }}
    >
      <Icon icon={icon} width={20} />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {hint && run && <Icon icon={right} width={15} />}
    </button>
  );
  return (
    <QuickPanel anchor={anchor} close={close} className="account-panel" label={T("Account", "アカウント")}>
      <div className="account-actions" onKeyDown={navigate}>
        <div className="account-identity">
          {picture ? (
            <img src={picture} alt="" width="38" height="38" />
          ) : (
            <span className="account-building">
              <Icon icon={building} width={22} />
            </span>
          )}
          <div>
            <b>{me?.name ?? session.workspace?.name ?? "OpenMimi"}</b>
            <small>
              {me ? (me.email ?? session.workspace?.name) : T("Shared workspace", "共有ワークスペース")}
            </small>
          </div>
          <button className="sheet-close" type="button" onClick={close} aria-label={T("Close", "閉じる")}>
            <Icon icon={closeIcon} width={21} />
          </button>
        </div>
        <div className="account-section">
          {action(settings, T("Settings", "設定"), () => go("/settings"))}
          {action(bot, T("Meeting bot", "会議ボット"), () => go("/settings/bot"))}
          {install && action(download, T("Install as an app", "アプリとしてインストール"), install)}
        </div>
        <div className="account-section">
          <fieldset className="quick-switch">
            <legend>
              <Icon icon={globe} width={20} />
              {T("Display language", "表示言語")}
            </legend>
            <div>
              {(["en", "ja"] as const).map((lang) => (
                <label key={lang}>
                  <input
                    type="radio"
                    name="display-language"
                    checked={prefs.lang === lang}
                    onChange={() => setPref({ lang })}
                  />
                  {prefs.lang === lang && <Icon icon={check} width={16} />}
                  <span lang={lang}>{lang === "en" ? "English" : "日本語"}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {action(
            sound,
            T("Transcription language", "文字起こし言語"),
            () => go("/settings/preferences"),
            spokenName(prefs.spoken),
          )}
        </div>
        <div className="account-section">
          {action(
            logout,
            T("Sign out", "サインアウト"),
            busy ? undefined : signOut,
            busy ? T("Finish the recording or upload first", "録音またはアップロードの完了後") : undefined,
          )}
        </div>
      </div>
    </QuickPanel>
  );
}
