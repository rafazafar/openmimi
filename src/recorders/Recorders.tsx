import { manifests } from "../../shared/recorders/catalog";
import { useCatalog } from "./useCatalog";
import { lazy, Suspense, useEffect, useState } from "react";
import type { Provider } from "../../shared/recorders/types";
import { T } from "../prefs";
import { useApp } from "../store";
import { Icon } from "../ui";
import { ConnectionDialog, sharedWarning } from "./ConnectionDialog";
import { families } from "./families";
import { Device } from "./icons";
import { AudioUpload, MethodPicker, type Method } from "./MethodPicker";
import { feedback } from "./Proof";
import { StorageImport, storageName } from "./StorageImport";
import { RecorderPanel } from "./RecorderPanel";

const isStorage = (provider: Provider): provider is "storage" => !!manifests[provider].storageFiles;
const isDoway = (provider: Provider): provider is "doway" => !!manifests[provider].bluetoothFiles;
const DowayImport = lazy(() => import("./DowayImport"));
const guide = "https://github.com/rafazafar/openmimi/blob/main/docs/voice-recorder-adapters.md";

export function RecordersPage() {
  const title = T("Recorders", "レコーダー"),
    catalog = useCatalog(true, true),
    data = catalog?.data;
  const { session, show, changed, dialog, say } = useApp();
  const fromShortcut = new URLSearchParams(location.search).get("device") === "doway";
  const [selection, select] = useState<Provider | undefined>(fromShortcut ? "doway" : undefined);
  const [method, choose] = useState<Method>();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(fromShortcut);
  const [locked, setLocked] = useState(false);
  const [working, setWorking] = useState<string>();
  const [created, setCreated] = useState<string>();
  const [oauthNotice, setOauthNotice] = useState<{ bad: boolean; text: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("plaud");
    if (!status) return;
    const oauthProvider = (Object.keys(manifests) as Provider[]).find((p) => manifests[p].oauth);
    if (oauthProvider) {
      select(oauthProvider);
      setOpen(true);
    }
    const id = params.get("id");
    const reason = params.get("reason");
    if (status === "pending") {
      if (id) setCreated(id);
      setOauthNotice({
        bad: false,
        text: T(
          "Plaud connected. Select Sync now to import recordings.",
          "Plaud を接続しました。「今すぐ同期」で録音を取り込んでください。",
        ),
      });
    } else if (status === "connected" || status === "reconnected") {
      if (id) setCreated(id);
      const message =
        status === "reconnected"
          ? T(
              "Plaud reconnected. Sync started in the background.",
              "Plaud を再接続しました。バックグラウンドで同期を開始しました。",
            )
          : T(
              "Plaud connected. Initial sync started in the background.",
              "Plaud を接続しました。バックグラウンドで初回同期を開始しました。",
            );
      setOauthNotice({ bad: false, text: message });
      say(message);
      changed();
    } else if (status === "error") {
      const message = feedback(reason ?? "oauth_error");
      setOauthNotice({ bad: true, text: message });
      say(message, true);
    }
    params.delete("plaud");
    params.delete("id");
    params.delete("reason");
    const nextSearch = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (nextSearch ? "?" + nextSearch : "") + window.location.hash,
    );
  }, [changed, say]);
  // Move focus to the saved settings after the catalog refreshes.
  useEffect(() => {
    if (!created || dialog || !data?.sources.some((s) => s.id === created)) return;
    const group = document.getElementById("recorder-" + created);
    group?.focus({ preventScroll: true });
    group?.scrollIntoView({ block: "center" });
    setCreated(undefined);
  }, [created, data, dialog]);
  useEffect(() => {
    document.title = title + " · OpenMimi";
  }, [title]);
  // The app shell can outlive a session. Drop dialogs and one-time proofs on every exit.
  useEffect(() => {
    const close = () => show(null);
    addEventListener("pagehide", close);
    return () => {
      removeEventListener("pagehide", close);
      close();
    };
  }, [session, show]);
  const [more, setMore] = useState(false);
  const all = families(data);
  const extra = all.filter((f) => !f.sources.length && !manifests[f.provider].featured);
  const expanded = more || extra.some((f) => f.provider === selection);
  const family =
    all.find((f) => f.sources.some((s) => s.id === working)) ??
    all.find((f) => f.provider === selection) ??
    all.find((f) => f.sources.length) ??
    all[0]!;
  const { provider, sources } = family;
  const viewing = !!sources.length && !adding;
  const active = working && sources.some((s) => s.id === working);
  const blocked = locked || !!active;
  useEffect(() => {
    if (!blocked) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const leave = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest("a");
      if (
        !link ||
        link.target === "_blank" ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (
        !window.confirm(
          T(
            "Leave this page? Unsaved recordings will be lost.",
            "このページを離れると、未保存の録音は失われます。移動しますか？",
          ),
        )
      )
        event.preventDefault();
    };
    addEventListener("beforeunload", warn);
    document.addEventListener("click", leave, true);
    return () => {
      removeEventListener("beforeunload", warn);
      document.removeEventListener("click", leave, true);
    };
  }, [blocked]);
  function focus(id: string) {
    requestAnimationFrame(() => {
      const element = document.getElementById(id);
      element?.focus({ preventScroll: true });
      element?.scrollIntoView({ block: "nearest" });
    });
  }
  function switchView(next?: Provider) {
    if (blocked) return;
    select(next ?? provider);
    choose(undefined);
    setAdding(false);
    setOpen(!!next);
    focus(next ? "recorder-pane" : "choice-" + provider);
  }
  function back() {
    if (method) {
      choose(undefined);
      focus("recorder-pane");
    } else if (adding) {
      setAdding(false);
      focus("recorder-pane");
    } else switchView();
  }
  function choice(f: typeof family) {
    return (
      <button
        key={f.provider}
        id={"choice-" + f.provider}
        className="recorder-choice"
        aria-pressed={provider === f.provider}
        aria-controls="recorder-pane"
        disabled={blocked}
        onClick={() => switchView(f.provider)}
      >
        <span className="recorder-art">
          <Device provider={f.provider} />
        </span>
        <span>
          <b>{manifests[f.provider].storageFiles ? storageName() : f.name}</b>
          {!!f.sources.length && !isDoway(f.provider) && <em>{T("Saved", "登録済み")}</em>}
          <small>
            {manifests[f.provider].storageFiles
              ? T("ZOOM, Sony, QZT and more", "ZOOM、Sony、QZT など")
              : f.models.join(", ")}
          </small>
        </span>
        <Icon n="right" size={17} />
      </button>
    );
  }
  return (
    <div className="card recorders apps">
      <div className={"recorder-wrap" + (open || blocked ? " detail-open" : "")}>
        <header className="recorder-heading">
          <h1>
            {title}{" "}
            {data === undefined && (
              <i className="spin" role="status" aria-label={T("Loading", "読み込み中")} />
            )}
          </h1>
          <p>{T("Choose your recorder to get started.", "お使いのレコーダーを選択してください。")}</p>
          <AudioUpload />
        </header>
        {oauthNotice && (
          <div className={"notice" + (oauthNotice.bad ? " bad" : "")} role="status">
            <p>{oauthNotice.text}</p>
            <button className="button plain" onClick={() => setOauthNotice(null)}>
              {T("Dismiss", "閉じる")}
            </button>
          </div>
        )}
        {catalog?.stale && (
          <div className="notice bad" role="status">
            <p>
              {T(
                "Couldn’t refresh connections. Showing the last available settings.",
                "接続先を更新できなかったため、前回の設定を表示しています。",
              )}
            </p>
            <button className="button" onClick={changed}>
              {T("Retry", "再試行")}
            </button>
          </div>
        )}
        {(data === null || data?.envError) && (
          <div className="notice bad" role="status">
            <p>
              {data === null
                ? T(
                    "Couldn’t load your connections. Showing supported devices.",
                    "接続先を読み込めなかったため対応機種を表示しています。",
                  )
                : T(
                    "Some server profiles couldn’t load. Ask the operator to check recorder settings.",
                    "サーバー設定の読み込みに失敗しました。管理者にレコーダー設定の確認を依頼してください。",
                  )}
            </p>
            <button className="button" onClick={changed}>
              {T("Retry", "再試行")}
            </button>
          </div>
        )}
        <div
          className="recorder-layout"
          onKeyDown={(e) => {
            if (
              e.key === "Escape" &&
              !blocked &&
              !dialog &&
              !e.defaultPrevented &&
              !(e.target instanceof HTMLSelectElement)
            )
              back();
          }}
        >
          <div className="recorder-list">
            {all.filter((f) => !extra.includes(f)).map(choice)}
            {!!extra.length && (
              <button
                className="more-recorders"
                disabled={blocked}
                aria-expanded={expanded}
                onClick={() => {
                  if (extra.includes(family)) switchView(all[0]!.provider);
                  setMore(!expanded);
                }}
              >
                <span>
                  {extra.slice(0, 3).map((f) => (
                    <Device key={f.provider} provider={f.provider} />
                  ))}
                </span>
                {T("More recorders", "その他のレコーダー")}
                <Icon n="right" size={16} />
              </button>
            )}
            {expanded && extra.map(choice)}
          </div>
          <section id="recorder-pane" className="recorder-pane" aria-label={family.name} tabIndex={-1}>
            {!method && !blocked && (
              <button className={adding ? "pane-back" : "pane-back mobile-back"} onClick={back}>
                <Icon n="left" size={16} />
                {adding ? T("Back", "戻る") : title}
              </button>
            )}
            {isStorage(provider) ? (
              <StorageImport
                key={session.me?.id}
                source={sources.find((s) => s.managedBy === "user")}
                disabled={!data || !!catalog?.stale}
                lock={setLocked}
                activate={() => {
                  select("storage");
                  setOpen(true);
                }}
              />
            ) : isDoway(provider) ? (
              <Suspense fallback={<span className="spin" />}>
                <DowayImport
                  key={session.me?.id}
                  sources={sources}
                  disabled={!data || !!catalog?.stale}
                  lock={setLocked}
                  activate={() => {
                    select("doway");
                    setOpen(true);
                  }}
                />
              </Suspense>
            ) : method ? (
              <ConnectionDialog
                key={session.me?.id + method}
                provider={provider}
                method={method}
                onLock={setLocked}
                back={back}
                onCreated={(id) => {
                  setCreated(id);
                  choose(undefined);
                  setAdding(false);
                }}
              />
            ) : viewing ? (
              <div className="saved-recorders" key={provider}>
                <div className="recorder-hero">
                  <Device provider={provider} />
                </div>
                <h2>{family.name}</h2>
                {sources.map((source) => (
                  <div
                    key={source.id}
                    id={"recorder-" + source.id}
                    className="recorder-source"
                    tabIndex={-1}
                    role="group"
                    aria-label={source.label}
                    inert={!!active && working !== source.id}
                  >
                    <RecorderPanel
                      source={source}
                      adapters={family.paths.filter((d) => source.paths.includes(d.id))}
                      onWorking={setWorking}
                    />
                  </div>
                ))}
                {!blocked && (
                  <button
                    className="button plain add-recorder"
                    onClick={() => {
                      select(provider);
                      setOpen(true);
                      setAdding(true);
                      focus("recorder-pane");
                    }}
                  >
                    <Icon n="plus" size={16} />
                    {T("Add another", "接続を追加")}
                  </button>
                )}
              </div>
            ) : (
              <MethodPicker
                key={provider}
                provider={provider}
                disabled={!data}
                choose={(id) => {
                  select(provider);
                  setOpen(true);
                  choose(id);
                  focus("recorder-pane");
                }}
              />
            )}
          </section>
        </div>
        <footer className="recorder-note">
          <a className="link" href={guide} target="_blank" rel="noopener">
            {T("Setup guide", "設定ガイド")} ↗
          </a>
          <span>
            {T(
              "OpenMimi is not affiliated with these manufacturers.",
              "OpenMimi は各メーカーと提携していません。",
            )}
          </span>
          {!session.accounts && !method && <span>{sharedWarning()}</span>}
        </footer>
      </div>
    </div>
  );
}
