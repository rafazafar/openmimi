import { useEffect, useState } from "react";
import { PROTOCOL, type Online, type Phase, type Service } from "../shared/runner";
import { call, read, ApiError } from "./api/transport";
import { T, message } from "./prefs";
import { useApp, type Place } from "./store";
import { Row } from "./SettingsControls";

type List = {
  keys: { id: string; name: string; version: number | null; seen: number | null }[];
  online: Online[];
};
export const botPhase = (phase: Phase) =>
  ({
    joining: T("Joining the call", "会議に参加しています"),
    lobby: T("Waiting for admission", "参加の承認を待っています"),
    recording: T("Recording", "録音中"),
    finishing: T("Saving recording", "録音を保存しています"),
  })[phase];
export const botError = (reason: string) =>
  new Map([
    [
      "refused",
      T(
        "The recorder could not join or announce itself. Use the Chrome extension.",
        "参加または録音の通知ができません。Chrome 拡張機能を使ってください。",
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
export function Runners() {
  const { attempt } = useApp(),
    [list, set] = useState<List>(),
    [error, problem] = useState(""),
    [name, rename] = useState(""),
    [command, show] = useState(""),
    [browser, choose] = useState(false);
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
              "Copy this command now. You cannot view the key again.",
              "今すぐコマンドをコピーしてください。キーは再表示できません。",
            )}
          </b>
          <textarea readOnly rows={5} value={command} onFocus={(e) => e.target.select()} />
          <div>
            <button
              className="button primary"
              onClick={() =>
                void attempt(() => navigator.clipboard.writeText(command), T("Copied", "コピーしました"))
              }
            >
              {T("Copy command", "コマンドをコピー")}
            </button>{" "}
            <button className="button" onClick={() => show("")}>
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
              const { secret, id } = (await (await call("/runners", "POST", { name })).json()) as {
                secret: string;
                id: string;
              };
              show(
                `docker run -d --restart unless-stopped -e OPENMIMI_URL=${location.origin} -e RUNNER_KEY=${secret} -v openmimi-${id}:/data ghcr.io/rafazafar/openmimi-runner${browser ? ":browser" : ""}`,
              );
              rename("");
              await load();
            });
          }}
        >
          <label>
            {T("Runner name", "ランナー名")}
            <input required maxLength={80} value={name} onChange={(e) => rename(e.target.value)} />
          </label>
          <label>
            <input type="checkbox" checked={browser} onChange={(e) => choose(e.target.checked)} />{" "}
            {T("Include Google Meet", "Google Meet も使用する")}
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
                    show("");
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
