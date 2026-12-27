import { GoogleRunner } from "./GoogleRunner";
import { useEffect, useState } from "react";
import { PROTOCOL, type Online, type Phase, type Service } from "../shared/runner";
import { call, read, ApiError } from "./api/transport";
import { T, message } from "./prefs";
import { useApp, type Place } from "./store";
import { Row } from "./SettingsControls";

type MeetStatus = "signin" | "available" | "busy" | "missing" | "checking" | "error";
async function checkMeet(): Promise<MeetStatus> {
  try {
    return (await read<{ status: MeetStatus }>("/runners/meet")).status;
  } catch {
    return "error";
  }
}
export function useMeetStatus() {
  const [status, setStatus] = useState<MeetStatus>("checking");
  useEffect(() => {
    let active = true;
    async function refresh() {
      if (document.hidden) return;
      const next = await checkMeet();
      if (active) setStatus(next);
    }
    void refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return {
    available: status === "available",
    canSend: async () => status === "available" && (await checkMeet()) === "available",
    hint: {
      available: undefined,
      checking: T("Checking runner…", "ランナーを確認中…"),
      signin: T("Google sign-in required", "Google へのログインが必要です"),
      busy: T("Runner busy", "ランナーは使用中です"),
      missing: T("Runner not set up", "ランナーが未設定です"),
      error: T("Cannot check runner", "ランナーを確認できません"),
    }[status],
  };
}

type List = {
  keys: { id: string; name: string; version: number | null; seen: number | null }[];
  online: Online[];
};
export const botPhase = (phase: Phase) =>
  ({
    joining: T("Joining the call", "会議に参加しています"),
    lobby: T("Requesting access to the meeting", "会議への参加をリクエストしています"),
    announcing: T(
      "Joined the meeting. Sending the recording notice…",
      "会議に参加しました。録音開始の通知を送信しています。",
    ),
    recording: T("Recording", "録音中"),
    finishing: T("Saving recording", "録音を保存しています"),
  })[phase];
export const botError = (reason: string) =>
  new Map([
    [
      "signin-required",
      T("Reconnect Google in runner settings.", "ランナー設定で Google に再接続してください。"),
    ],
    [
      "guest-blocked",
      T(
        "Google Meet blocked the recorder before it could ask to join. Check that the host is in the call and that guests can join without signing in.",
        "Google Meet がボットの参加をブロックしました。主催者が会議に参加していることと、ログインしていないゲストが参加できることを確認してください。",
      ),
    ],
    [
      "refused",
      T(
        "The recorder could not start recording. Check the meeting link and chat permissions, then try again.",
        "録音を開始できませんでした。会議のリンクとチャットの権限を確認してから、再試行してください。",
      ),
    ],
    [
      "notice-failed",
      T(
        "The recorder joined but could not confirm the recording notice in chat. Recording did not start. Check that participants can send chat messages.",
        "会議に参加しましたが、チャットで録音開始の通知を確認できませんでした。録音は開始していません。参加者がメッセージを送信できることを確認してください。",
      ),
    ],
    [
      "not-admitted",
      T(
        "The host did not admit the recorder within 10 minutes. Use the Chrome extension.",
        "10 分以内に参加が承認されませんでした。Chrome 拡張機能を使ってください。",
      ),
    ],
    ["no-runner", T("No runner is available.", "使用できるランナーがありません。")],
    ["call-ended", T("The call ended before recording started.", "録音の開始前に会議が終了しました。")],
    ["nobody-spoke", T("The recorder received no speech.", "音声を検出できませんでした。")],
    ["lost", T("The recorder lost its connection.", "レコーダーの接続が切れました。")],
    ["bad-credentials", T("Check the Discord token.", "Discord のトークンを確認してください。")],
  ]).get(reason);
export async function sendRecorder(url: string, place?: Partial<Place>) {
  try {
    const status = await checkMeet();
    if (status === "busy") throw Error(T("Runner busy", "ランナーは使用中です"));
    if (status === "signin") throw Error(botError("signin-required"));
    if (status !== "available") throw Error(botError("no-runner"));
    return (
      (await (await call("/bots", "POST", { url, ...place, locale: T("en", "ja") })).json()) as { id: string }
    ).id;
  } catch (e) {
    if (e instanceof ApiError && e.status === 503) throw Error(botError("no-runner"));
    if (e instanceof ApiError && e.status === 409)
      throw Error(T("A recorder is already in this call.", "この会議では録音中です。"));
    throw e;
  }
}
export function StopBot({ id, phase, owner }: { id: string; phase: Phase; owner: boolean }) {
  const { attempt } = useApp(),
    [sent, set] = useState(false);
  return (
    <div className="notice">
      <p>{botPhase(phase)}</p>
      {owner && phase !== "finishing" && (
        <button
          className="button"
          disabled={sent}
          onClick={async () => set(await attempt(() => call(`/bots/${id}/stop`, "POST")))}
        >
          {sent ? T("Stopping…", "停止中…") : T("Stop recorder", "録音を停止")}
        </button>
      )}
    </div>
  );
}
const image = "ghcr.io/rafazafar/openmimi-runner:browser";
type RunnerKey = { secret: string; id: string };

function setupText({ secret, id }: RunnerKey, compose: boolean) {
  const volume = `openmimi-${id}`;
  if (!compose)
    return `docker run -d --init --restart unless-stopped --stop-timeout 60 -e OPENMIMI_URL=${location.origin} -e RUNNER_KEY=${secret} -v ${volume}:/data ${image}`;
  return `services:
  runner:
    image: ${image}
    restart: unless-stopped
    init: true
    stop_grace_period: 60s
    environment:
      OPENMIMI_URL: "${location.origin}"
      RUNNER_KEY: "${secret}"
    volumes:
      - data:/data
volumes:
  data:
    name: ${volume}`;
}

export function Runners() {
  const { attempt } = useApp(),
    [list, set] = useState<List>(),
    [error, problem] = useState(""),
    [name, rename] = useState(""),
    [key, show] = useState<RunnerKey>(),
    [compose, setCompose] = useState(false),
    command = key ? setupText(key, compose) : "";
  async function load() {
    try {
      set(await read<List>("/runners"));
      problem("");
    } catch (e) {
      problem(message(e));
    }
  }
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <p>
        {T(
          "Only link machines you trust. The operator can hear recorded calls and see the Discord bot token.",
          "信頼できる端末だけを連携してください。管理者は録音した音声と Discord ボットのトークンにアクセスできます。",
        )}
      </p>
      {command ? (
        <div className="runner-form">
          <b>
            {T(
              "Copy one setup now. It contains a private key that you cannot view again.",
              "いずれかの設定をコピーして安全に保管してください。キーは再表示できません。",
            )}
          </b>
          <label>
            {T("Deployment method", "デプロイ方法")}
            <select
              value={compose ? "compose" : "run"}
              onChange={(e) => setCompose(e.target.value === "compose")}
            >
              <option value="run">Docker Run</option>
              <option value="compose">Docker Compose</option>
            </select>
          </label>
          {compose && (
            <span>
              {T(
                "Paste this into Dokploy or save it as compose.yaml and run docker compose up -d.",
                "Dokploy に貼り付けるか、compose.yaml に保存して docker compose up -d を実行してください。",
              )}
            </span>
          )}
          <textarea
            aria-label={compose ? "Docker Compose" : "Docker Run"}
            spellCheck={false}
            readOnly
            rows={compose ? 14 : 5}
            value={command}
            onFocus={(e) => e.target.select()}
          />
          <div>
            <button
              className="button primary"
              onClick={() =>
                void attempt(() => navigator.clipboard.writeText(command), T("Copied", "コピーしました"))
              }
            >
              {compose ? T("Copy YAML", "YAML をコピー") : T("Copy command", "コマンドをコピー")}
            </button>{" "}
            <button className="button" onClick={() => show(undefined)}>
              {T("Done", "完了")}
            </button>
          </div>
        </div>
      ) : (
        <form
          className="runner-form"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(async () => {
              const response = await call("/runners", "POST", { name });
              show((await response.json()) as RunnerKey);
              rename("");
              await load();
            });
          }}
        >
          <label>
            {T("Runner name", "ランナー名")}
            <input required maxLength={80} value={name} onChange={(e) => rename(e.target.value)} />
          </label>
          <button className="button primary" disabled={!name.trim()}>
            {T("Add runner", "ランナーを追加")}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {list?.keys.map((k) => {
        const machines = list.online.filter((i) => i.key === k.id);
        return (
          <Row
            key={k.id}
            name={k.name}
            hint={
              <>
                {k.version !== null && k.version !== PROTOCOL
                  ? T("Update the runner", "ランナーを更新してください")
                  : machines.length
                    ? T("Online", "オンライン")
                    : T("Offline", "オフライン")}
                {machines.map((m) => (
                  <span key={m.instance}>
                    <br />
                    {m.instance.slice(0, 8)} ·{" "}
                    {Object.entries(m.capacity)
                      .filter(([, n]) => n)
                      .map(([s, n]) => s + " " + (n - (m.free[s as Service] ?? 0)) + "/" + n)
                      .join(" · ")}{" "}
                    {T("in use", "使用中")}
                    <GoogleRunner runner={m} />
                  </span>
                ))}
              </>
            }
          >
            <button
              className="button"
              onClick={() => {
                if (
                  confirm(
                    T(
                      "Disconnect all runners with this key?",
                      "このキーを使うすべてのランナーを切断しますか？",
                    ),
                  )
                )
                  void attempt(async () => {
                    await call(`/runners/${k.id}`, "DELETE");
                    show(undefined);
                    await load();
                  });
              }}
            >
              {T("Revoke key", "キーを無効化")}
            </button>
          </Row>
        );
      })}
    </>
  );
}
