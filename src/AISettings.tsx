import { useEffect, useId, useRef, useState } from "react";
import {
  isLanguage,
  compatible,
  cleanUrl,
  effortPattern,
  modelPattern,
  NOVA,
  effectiveRoute,
  languageFeatures,
  type AIChange,
  type AISettings as Settings,
  type Connection,
  type Feature,
  type Protocol,
  type Route,
} from "../shared/aiSettings";
import { aiSettingsApi } from "./api/aiSettings";
import { ApiError } from "./api/transport";
import { message, T, TT } from "./prefs";
import { useApp } from "./store";
import { Dialog, Icon, IconButton, Select } from "./ui";

type RouteKey = Feature | "default";
type Write = (change: Exclude<AIChange, { op: "test" }>) => Promise<void>;
const names: Record<RouteKey, [string, string]> = {
  default: ["Workspace default", "ワークスペースの既定"],
  minutes: ["Meeting minutes", "議事録"],
  ask: ["Ask AI", "AI に質問"],
  insights: ["Meeting insights", "会議の分析"],
  translate: ["Translation", "翻訳"],
  knowledge: ["Project knowledge", "プロジェクトのナレッジ"],
  speech: ["Transcription", "文字起こし"],
  live: ["Real-time transcription", "リアルタイム文字起こし"],
};
const protocols: Record<Protocol, string> = {
  responses: "OpenAI Responses",
  chat: "OpenAI Chat Completions",
  elevenlabs: "ElevenLabs",
  workers: "Workers AI",
};
function inheritance(settings: Settings, feature: RouteKey) {
  if (feature === "default") return T("Server defaults", "サーバーの既定");
  if (settings.routes.default && isLanguage(feature)) return TT(names.default);
  if (feature === "live" && settings.routes.speech)
    return T("Follows transcription", "文字起こしの設定を使用");
  return T("Server default", "サーバーの既定");
}

function defaultModel(settings: Settings, connection: Connection, feature: RouteKey): string {
  if (feature === "speech" && connection.protocol === "workers") return NOVA;
  const route = settings.defaults[feature === "default" ? "minutes" : feature];
  if (route?.connection === connection.id) return route.model;
  if (connection.protocol === "workers") return "@cf/openai/gpt-oss-120b";
  if (connection.protocol === "elevenlabs") return feature === "live" ? "scribe_v3_live" : "scribe_v3";
  return "";
}

function RouteRow({ settings, feature, edit }: { settings: Settings; feature: RouteKey; edit: () => void }) {
  const override = settings.routes[feature];
  const route = feature === "default" ? override : effectiveRoute(settings, feature);
  const connection = settings.connections.find((item) => item.id === route?.connection);
  const label = TT(names[feature]);
  return (
    <li className={feature === "default" ? "ai-row ai-default-row" : "ai-row"}>
      <div className="ai-row-label">
        <span>{label}</span>
        {feature === "default" && (
          <small>{T("For language features without an override", "個別設定がない AI 機能に適用")}</small>
        )}
      </div>
      <div className="ai-row-value">
        {route && connection ? (
          <>
            <span className="ai-model-id">{route.model}</span>
            <small>
              {[
                connection.name,
                feature !== "default" &&
                  (override ? T("Override", "個別設定") : inheritance(settings, feature)),
                route.effort && T(`Effort ${route.effort}`, `推論の強度 ${route.effort}`),
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </>
        ) : (
          <>
            <span>
              {feature === "default" ? inheritance(settings, feature) : T("Unavailable", "使用できません")}
            </span>
            {feature === "live" && <small>{T("Requires ElevenLabs", "ElevenLabs が必要")}</small>}
          </>
        )}
      </div>
      <IconButton icon="edit" label={T(`Edit ${label}`, `${label}を編集`)} onClick={edit} />
    </li>
  );
}

function EditRoute({
  settings,
  feature,
  close,
  write,
  test,
  showConnections,
}: {
  settings: Settings;
  feature: RouteKey;
  close: () => void;
  write: Write;
  test: (feature: Feature, route: Route) => Promise<{ ms: number }>;
  showConnections: () => void;
}) {
  const candidates = settings.connections.filter((item) => compatible(item, feature));
  const saved = settings.routes[feature];
  const effective = feature === "default" ? saved : effectiveRoute(settings, feature);
  const [draft, setDraft] = useState<Route>(() => {
    if (effective && candidates.some((item) => item.id === effective.connection)) return effective;
    const first = candidates[0];
    return first
      ? { connection: first.id, model: defaultModel(settings, first, feature) }
      : { connection: "", model: "" };
  });
  const [saving, setSaving] = useState(false),
    [testing, setTesting] = useState(false),
    [problem, setProblem] = useState(""),
    [passed, setPassed] = useState<number>(),
    rev = useRef(settings.rev),
    inputId = useId();
  const outdated = rev.current !== settings.rev;
  const pending = saving || testing;
  const connection = candidates.find((item) => item.id === draft.connection);
  const fixed = feature === "speech" && connection?.protocol === "workers";
  const changed =
    !saved ||
    draft.connection !== saved.connection ||
    draft.model.trim() !== saved.model ||
    (draft.effort?.trim() || undefined) !== saved.effort;
  const title = T(`Edit ${TT(names[feature])}`, `${TT(names[feature])}を編集`);
  const clearLabel =
    feature === "default"
      ? T("Use server defaults", "サーバーの既定に戻す")
      : feature === "live" && settings.routes.speech
        ? T("Follow transcription", "文字起こしの設定を使用")
        : isLanguage(feature) && settings.routes.default
          ? T("Use workspace default", "ワークスペースの既定に戻す")
          : T("Use server default", "サーバーの既定に戻す");
  const edit = (change: Partial<Route>) => {
    setDraft((value) => ({ ...value, ...change }));
    setPassed(undefined);
    setProblem("");
  };
  const validate = (): Route | undefined => {
    const model = draft.model.trim(),
      effort = draft.effort?.trim();
    if (
      !connection ||
      !modelPattern.test(model) ||
      (connection.protocol === "workers" && !model.startsWith("@cf/"))
    ) {
      setProblem(
        connection?.protocol === "workers"
          ? T(
              "Enter a Workers AI model ID starting with @cf/.",
              "@cf/ で始まる Workers AI のモデル ID を入力してください。",
            )
          : T("Enter a valid model ID.", "有効なモデル ID を入力してください。"),
      );
      return;
    }
    if (effort && !effortPattern.test(effort)) {
      setProblem(
        T(
          "Use up to 32 letters, numbers, underscores, or hyphens for reasoning effort.",
          "推論の強度は、英数字・アンダースコア・ハイフンで32文字以内にしてください。",
        ),
      );
      return;
    }
    return { connection: connection.id, model, ...(isLanguage(feature) && effort ? { effort } : {}) };
  };
  const save = async (clear = false) => {
    if (pending || outdated) return;
    const routes = { ...settings.routes };
    if (clear) delete routes[feature];
    else {
      const next = validate();
      if (!next) return;
      routes[feature] = next;
    }
    setSaving(true);
    setProblem("");
    try {
      await write({ op: "routes", routes });
      close();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setSaving(false);
    }
  };
  const check = async () => {
    if (pending || outdated) return;
    const route = validate();
    if (!route) return;
    setProblem("");
    setPassed(undefined);
    setTesting(true);
    try {
      const result = await test(feature === "default" ? "minutes" : feature, route);
      setPassed(result.ms);
    } catch (e) {
      setProblem(message(e));
    } finally {
      setTesting(false);
    }
  };

  if (!candidates.length)
    return (
      <Dialog
        title={title}
        onClose={close}
        actions={
          <button type="button" className="button" onClick={showConnections}>
            {T("Go to connections", "接続の設定に移動")}
          </button>
        }
      >
        <p>
          {feature === "live"
            ? T(
                "Add an ElevenLabs connection to use a real-time transcription model.",
                "リアルタイム文字起こしを使うには、ElevenLabs の接続を追加してください。",
              )
            : T(
                "Add a compatible connection to configure this feature.",
                "この機能を設定するには、対応する接続を追加してください。",
              )}
        </p>
        {saved && (
          <button
            type="button"
            className="button"
            disabled={pending || outdated}
            onClick={() => void save(true)}
          >
            {clearLabel}
          </button>
        )}
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
      </Dialog>
    );
  return (
    <Dialog
      title={title}
      onClose={close}
      dismissible={!saving}
      onSubmit={() => void save()}
      actions={
        <>
          {saved && (
            <button
              type="button"
              className="button plain ai-reset-route"
              disabled={pending || outdated}
              onClick={() => void save(true)}
            >
              {clearLabel}
            </button>
          )}
          <button type="button" className="button" disabled={saving} onClick={close}>
            {T("Cancel", "キャンセル")}
          </button>
          <button
            className="button primary"
            disabled={pending || outdated || !changed || !draft.model.trim()}
          >
            {saving ? T("Saving…", "保存中…") : T("Save", "保存")}
          </button>
        </>
      }
    >
      <label className="field" htmlFor={inputId}>
        <span>{T("Connection", "接続")}</span>
        <Select
          id={inputId}
          value={draft.connection}
          options={candidates.map((item) => [item.id, item.name])}
          disabled={pending || outdated}
          onChange={(id) => {
            const item = candidates.find((candidate) => candidate.id === id);
            if (item)
              edit({ connection: id, model: defaultModel(settings, item, feature), effort: undefined });
          }}
        />
      </label>
      <label className="field">
        <span>{T("Model ID", "モデル ID")}</span>
        <input
          required
          maxLength={200}
          value={draft.model}
          readOnly={fixed}
          disabled={pending || outdated}
          spellCheck={false}
          onChange={(e) => edit({ model: e.target.value })}
        />
        {fixed && (
          <small>
            {T(
              "Workers AI uses this fixed transcription model.",
              "Workers AI の文字起こしモデルは固定です。",
            )}
          </small>
        )}
      </label>
      {isLanguage(feature) && (
        <label className="field">
          <span>{T("Reasoning effort (optional)", "推論の強度（任意）")}</span>
          <input
            value={draft.effort ?? ""}
            maxLength={32}
            placeholder={T("Provider default", "プロバイダーの既定")}
            disabled={pending || outdated}
            spellCheck={false}
            onChange={(e) => edit({ effort: e.target.value })}
          />
          <small>
            {T("Use a value supported by the chosen model.", "選んだモデルが対応する値を入力してください。")}
          </small>
        </label>
      )}
      {isLanguage(feature) && (
        <div className="ai-test">
          <button
            type="button"
            className="button"
            disabled={pending || outdated || !draft.model.trim()}
            onClick={() => void check()}
          >
            <Icon n="play" size={14} />
            {testing ? T("Testing…", "テスト中…") : T("Test", "テスト")}
          </button>
          <p className="hint">
            {T(
              "Sends a small sample request to the provider. The provider may charge for it.",
              "プロバイダーに短いテストデータを送信します。料金が発生する場合があります。",
            )}
          </p>
          {passed !== undefined && (
            <p className="ai-passed" role="status">
              <Icon n="check" size={15} />
              {T(`Test passed · ${passed.toLocaleString()} ms`, `テスト成功 · ${passed.toLocaleString()} ms`)}
            </p>
          )}
        </div>
      )}
      {(outdated || problem) && (
        <p className="problem" role="alert">
          {outdated
            ? T(
                "AI settings changed. Close this window and open it again.",
                "AI 設定が更新されました。この画面を閉じて開き直してください。",
              )
            : problem}
        </p>
      )}
    </Dialog>
  );
}

function EditConnection({
  connection,
  revision,
  close,
  write,
}: {
  connection?: Connection;
  revision: number;
  close: () => void;
  write: Write;
}) {
  const [name, setName] = useState(connection?.name ?? ""),
    [protocol, setProtocol] = useState<Exclude<Protocol, "workers">>(
      connection?.protocol === "workers" ? "responses" : (connection?.protocol ?? "responses"),
    ),
    [url, setUrl] = useState(connection?.url ?? ""),
    [key, setKey] = useState(""),
    [saving, setSaving] = useState(false),
    [problem, setProblem] = useState(""),
    id = useId(),
    openingRevision = useRef(revision);
  const outdated = revision !== openingRevision.current;
  const endpoint = cleanUrl(url);
  const keyRequired =
    !connection || protocol !== connection.protocol || (endpoint || url.trim()) !== connection.url;
  const save = async () => {
    if (saving || outdated || !name.trim()) return;
    if (!endpoint) {
      setProblem(
        T(
          "Enter a public HTTPS base URL without credentials, a query, or a fragment.",
          "認証情報、クエリ、フラグメントを含まない公開 HTTPS URL を入力してください。",
        ),
      );
      return;
    }
    if ((keyRequired && !key) || (key && !/^[!-~]{1,4096}$/.test(key))) {
      setProblem(
        T("Enter a valid API key without spaces.", "空白を含まない有効な API キーを入力してください。"),
      );
      return;
    }
    setProblem("");
    setSaving(true);
    try {
      await write({
        op: "connection",
        id: connection?.id,
        name: name.trim(),
        protocol,
        url: endpoint,
        ...(key ? { key } : {}),
      });
      close();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      title={connection ? T("Edit connection", "接続を編集") : T("Add connection", "接続を追加")}
      onClose={close}
      onSubmit={() => void save()}
      dismissible={!saving}
      actions={
        <>
          <button type="button" className="button" onClick={close} disabled={saving}>
            {T("Cancel", "キャンセル")}
          </button>
          <button
            className="button primary"
            disabled={saving || outdated || !name.trim() || !url.trim() || (keyRequired && !key)}
          >
            {saving ? T("Saving…", "保存中…") : T("Save connection", "接続を保存")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{T("Name", "名前")}</span>
        <input
          maxLength={80}
          required
          value={name}
          disabled={saving}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="field" htmlFor={id}>
        <span>{T("Protocol", "プロトコル")}</span>
        <Select
          id={id}
          value={protocol}
          options={[
            ["responses", protocols.responses],
            ["chat", protocols.chat],
            ["elevenlabs", protocols.elevenlabs],
          ]}
          disabled={saving}
          onChange={setProtocol}
        />
      </label>
      <label className="field">
        <span>{T("Base URL", "ベース URL")}</span>
        <input
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={protocol === "elevenlabs" ? "https://api.elevenlabs.io" : "https://api.example.com/v1"}
          maxLength={1024}
          required
          value={url}
          disabled={saving}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <label className="field">
        <span>
          {keyRequired ? T("API key", "API キー") : T("New API key (optional)", "新しい API キー（任意）")}
        </span>
        <input
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          required={keyRequired}
          maxLength={4096}
          value={key}
          disabled={saving}
          onChange={(e) => setKey(e.target.value)}
        />
        <small>
          {connection && keyRequired
            ? T(
                "Enter the API key again when you change the URL or protocol.",
                "URL またはプロトコルを変える場合は、API キーを入力し直してください。",
              )
            : connection
              ? T(
                  "Leave this blank to keep the saved key.",
                  "保存済みのキーを使う場合は、空欄のままにしてください。",
                )
              : T(
                  "OpenMimi encrypts the key and does not show it after you save.",
                  "キーは暗号化して保存します。保存後は表示しません。",
                )}
        </small>
      </label>
      {(outdated || problem) && (
        <p className="problem" role="alert">
          {outdated
            ? T(
                "AI settings changed. Close this window and open it again.",
                "AI 設定が更新されました。この画面を閉じて開き直してください。",
              )
            : problem}
        </p>
      )}
    </Dialog>
  );
}

function RemoveConnection({
  connection,
  close,
  write,
}: {
  connection: Connection;
  close: () => void;
  write: Write;
}) {
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState("");
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      await write({ op: "remove", id: connection.id });
      close();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={T("Remove connection?", "接続を削除しますか？")}
      onClose={close}
      dismissible={!busy}
      onSubmit={() => void remove()}
      actions={
        <>
          <button type="button" className="button" onClick={close} disabled={busy}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button destructive" disabled={busy}>
            {busy ? T("Removing…", "削除中…") : T("Remove connection", "接続を削除")}
          </button>
        </>
      }
    >
      <p>
        {T(
          `OpenMimi will remove ${connection.name} and its saved API key.`,
          `${connection.name} と保存済みの API キーを削除します。`,
        )}
      </p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

export function AISettings() {
  const { refresh, say } = useApp(),
    [settings, setSettings] = useState<Settings>(),
    [loadingError, setLoadingError] = useState(""),
    [retry, setRetry] = useState(0),
    [route, setRoute] = useState<RouteKey>(),
    [connection, setConnection] = useState<{ existing?: Connection }>(),
    [remove, setRemove] = useState<Connection>(),
    connectionsHeader = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let current = true;
    void aiSettingsApi.get().then(
      (result) => {
        if (current) setSettings(result);
      },
      (error) => {
        if (current) setLoadingError(message(error));
      },
    );
    return () => {
      current = false;
    };
  }, [retry]);

  if (!settings)
    return (
      <div className="ai-settings">
        {loadingError ? (
          <div className="ai-error">
            <p className="problem" role="alert">
              {loadingError}
            </p>
            <button
              type="button"
              className="button"
              onClick={() => {
                setLoadingError("");
                setRetry((n) => n + 1);
              }}
            >
              {T("Try again", "再試行")}
            </button>
          </div>
        ) : (
          <div
            className="skeleton lines"
            role="status"
            aria-label={T("Loading AI settings", "AI 設定を読み込み中")}
          >
            <i />
            <i />
            <i />
          </div>
        )}
      </div>
    );

  const update = async <R,>(operation: () => Promise<R>): Promise<R> => {
    try {
      return await operation();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const current = await aiSettingsApi.get().catch(() => null);
        if (current) setSettings(current);
      }
      throw e;
    }
  };
  const write: Write = async (change) => {
    setSettings(await update(() => aiSettingsApi.change(change, settings.rev)));
    await refresh().catch(() => undefined);
    say(T("AI settings saved.", "AI 設定を保存しました。"));
  };
  const jumpToConnections = () => {
    setRoute(undefined);
    requestAnimationFrame(() => connectionsHeader.current?.focus());
  };
  const used = new Set(Object.values(settings.routes).map((item) => item?.connection));
  const renderRoute = (feature: RouteKey) => (
    <RouteRow key={feature} settings={settings} feature={feature} edit={() => setRoute(feature)} />
  );
  return (
    <div className="ai-settings">
      <p className="hint">
        {T(
          "Choose the models OpenMimi sends new requests to. Changes apply when you save.",
          "OpenMimi が新しい処理に使うモデルを設定します。保存すると設定が反映されます。",
        )}
      </p>
      <section aria-labelledby="ai-language-heading">
        <h2 id="ai-language-heading">{T("Language models", "言語モデル")}</h2>
        <ul className="ai-route-list">
          {renderRoute("default")}
          {languageFeatures.map(renderRoute)}
        </ul>
      </section>
      <section aria-labelledby="ai-transcription-heading">
        <h2 id="ai-transcription-heading">{T("Speech models", "音声モデル")}</h2>
        <ul className="ai-route-list">{(["speech", "live"] as const).map(renderRoute)}</ul>
      </section>
      <section aria-labelledby="ai-connections-heading">
        <div className="ai-section-heading">
          <h2 id="ai-connections-heading" ref={connectionsHeader} tabIndex={-1}>
            {T("Connections", "接続")}
          </h2>
          {settings.encryptedStorage && (
            <button type="button" className="button" onClick={() => setConnection({})}>
              <Icon n="plus" size={16} />
              {T("Add connection", "接続を追加")}
            </button>
          )}
        </div>
        {!settings.encryptedStorage && (
          <p className="hint ai-encryption-note">
            {T(
              "Set ENCRYPTION_KEY on the server to add or edit custom connections.",
              "カスタム接続を追加・編集するには、サーバーで ENCRYPTION_KEY を設定してください。",
            )}
          </p>
        )}
        {settings.connections.length > 0 ? (
          <ul className="ai-connection-list">
            {settings.connections.map((item) => (
              <li key={item.id} className="ai-row ai-connection-row">
                <div className="ai-row-label">
                  <span>{item.name}</span>
                  <small>
                    {protocols[item.protocol]} ·{" "}
                    {item.managed ? T("Custom", "カスタム") : T("From server", "サーバー設定")}
                  </small>
                </div>
                <div className="ai-row-value">
                  <small>
                    {item.url ||
                      (item.protocol === "workers"
                        ? T("Cloudflare binding", "Cloudflare バインディング")
                        : T("Provider default URL", "プロバイダーの既定 URL"))}
                  </small>
                </div>
                {item.managed && (
                  <div className="ai-connection-actions">
                    {settings.encryptedStorage && (
                      <IconButton
                        icon="edit"
                        label={T(`Edit connection ${item.name}`, `接続「${item.name}」を編集`)}
                        onClick={() => setConnection({ existing: item })}
                      />
                    )}
                    {used.has(item.id) ? (
                      <small className="ai-in-use">{T("In use", "使用中")}</small>
                    ) : (
                      <IconButton
                        icon="trash"
                        label={T(`Remove connection ${item.name}`, `接続「${item.name}」を削除`)}
                        onClick={() => setRemove(item)}
                      />
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint ai-encryption-note">
            {T("No connections are available yet.", "使用できる接続はまだありません。")}
          </p>
        )}
      </section>
      {route && (
        <EditRoute
          key={route}
          settings={settings}
          feature={route}
          close={() => setRoute(undefined)}
          write={write}
          test={(feature, value) => update(() => aiSettingsApi.test(feature, value, settings.rev))}
          showConnections={jumpToConnections}
        />
      )}
      {connection && (
        <EditConnection
          connection={connection.existing}
          revision={settings.rev}
          close={() => setConnection(undefined)}
          write={write}
        />
      )}
      {remove && <RemoveConnection connection={remove} close={() => setRemove(undefined)} write={write} />}
    </div>
  );
}
