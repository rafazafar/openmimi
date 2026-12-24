import { useEffect, useState } from "react";
import { call, read } from "./api/transport";
import { T } from "./prefs";
import { useApp } from "./store";
import { Row } from "./SettingsControls";

type Setup = { configured: boolean; links: { channel: string; destination: string; folder: string }[] };
export function Discord() {
  const { folders, attempt } = useApp(),
    [setup, set] = useState<Setup>();
  const load = async () => set(await read<Setup>("/discord"));
  useEffect(() => {
    void attempt(load);
  }, [attempt]);
  return (
    <details>
      <summary className="row">
        <b>Discord</b>
        {T("Manage channels", "チャンネルを管理")}
      </summary>
      <p>
        {T("Set the interactions URL to", "インタラクション URL を設定してください。")}{" "}
        <code>{location.origin}/p/discord</code>
      </p>
      {setup && !setup.configured && (
        <p>
          {T(
            "Set DISCORD_TOKEN and DISCORD_PUBLIC_KEY on the Worker.",
            "Worker に DISCORD_TOKEN と DISCORD_PUBLIC_KEY を設定してください。",
          )}
        </p>
      )}
      <p>
        {T(
          "Members can use /record and /stop in the linked voice channel. You own the recordings. Everyone in the destination text channel can read the minutes.",
          "連携した音声チャンネルで /record と /stop を使用できます。録音の所有者はあなたです。投稿先の全員が議事録を閲覧できます。",
        )}
      </p>
      <form
        className="runner-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          void attempt(async () => {
            await call("/discord", "POST", {
              ...Object.fromEntries(new FormData(form)),
              locale: T("en", "ja"),
            });
            form.reset();
            await load();
          });
        }}
      >
        {Object.entries({
          guild: T("Server ID", "サーバー ID"),
          channel: T("Voice channel ID", "音声チャンネル ID"),
          destination: T("Text channel ID for minutes", "議事録の投稿先チャンネル ID"),
        }).map(([key, label]) => (
          <label key={key}>
            {label}
            <input required name={key} pattern="[0-9]{16,20}" inputMode="numeric" />
          </label>
        ))}
        <label>
          {T("Project", "プロジェクト")}
          <select name="folder" required>
            <option value="">{T("Select project", "プロジェクトを選択")}</option>
            {folders
              ?.filter((f) => f.root && f.level === 2)
              .map((f) => (
                <option value={f.id} key={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
        </label>
        <button className="button primary">{T("Link channel", "チャンネルを連携")}</button>
      </form>
      {setup?.links.map((l) => (
        <Row
          key={l.channel}
          name={folders?.find((f) => f.id === l.folder)?.name ?? l.folder}
          hint={l.channel + " → " + l.destination}
        >
          <button
            className="button"
            onClick={() =>
              void attempt(async () => {
                await call(`/discord/${l.channel}`, "DELETE");
                await load();
              })
            }
          >
            {T("Unlink", "連携を解除")}
          </button>
        </Row>
      ))}
    </details>
  );
}
