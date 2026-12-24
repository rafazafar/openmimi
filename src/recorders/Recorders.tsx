import { useEffect, useState } from "react";
import type { Session } from "../../shared/types";
import { recorderRequest } from "../api";
import { setPref, T, usePrefs } from "../prefs";
import { useApp } from "../store";
import { Icon, IconButton, Link } from "../ui";
import { type Catalog, families, showPromo } from "./families";
import { RecorderPanel } from "./RecorderPanel";

const guide = "https://github.com/rafazafar/openmimi/blob/main/docs/voice-recorder-adapters.md";
const requests = new WeakMap<Session, { result: Promise<Catalog | null>; users: number }>();

function useCatalog(enabled = true) {
  const { session } = useApp(), [got, setGot] = useState<{ session: Session; data: Catalog | null }>();
  useEffect(() => {
    if (!enabled || !session.signedIn) return;
    let stale = false, settled = false;
    let request = requests.get(session);
    if (!request) {
      const result = recorderRequest<Catalog>("").then((v) => Array.isArray(v?.sources) ? v : null, () => null);
      request = { result, users: 0 };
      requests.set(session, request);
    }
    request.users++;
    request.result.then((data) => {
      settled = true;
      if (!stale) setGot({ session, data });
      if (!request.users) requests.delete(session);
    });
    return () => {
      stale = true;
      request.users--;
      if (!request.users && settled) requests.delete(session);
    };
  }, [enabled, session]);
  return got?.session === session ? got.data : undefined;
}

export function RecorderPromo({ onOpen }: { onOpen?: () => void }) {
  const { recorderPromoDismissed } = usePrefs(), data = useCatalog(!recorderPromoDismissed);
  if (!showPromo(recorderPromoDismissed, data)) return null;
  return <div className="notice recorder-promo">
    <Icon n="wave" />
    <p>{T("Have a Plaud, Omi or Pocket? Bring your recordings into OpenMimi.", "Plaud、Omi、Pocket などの録音を OpenMimi に取り込めます。")} <Link className="link" to="/recorders" onClick={onOpen}>{T("View recorders", "レコーダーを見る")}</Link></p>
    <IconButton icon="x" size={16} label={T("Dismiss recorder suggestion", "レコーダーの案内を閉じる")} onClick={() => setPref({ recorderPromoDismissed: true })} />
  </div>;
}

export function RecordersPage() {
  const title = T("Recorders", "レコーダー"), data = useCatalog();
  useEffect(() => { document.title = title + " · OpenMimi"; }, [title]);
  const labels = { audio: T("Audio", "音声"), transcript: T("Transcript", "文字起こし"), summary: T("Minutes", "議事録"), live: T("Live", "リアルタイム"), webhooks: T("Webhooks", "ウェブフック") };
  return (
    <div className="card recorders apps">
      <header><h1>{title} {data === undefined && <span className="spin" role="status" aria-label={T("Loading sources", "接続先を読み込み中")} />}</h1>
        <p>{T("Import recordings from a device or sync a connected account.", "端末から録音を取り込むか、連携済みのアカウントと同期できます。")}</p>
        <p className="hint">{T("Official and unofficial refer to the interfaces. OpenMimi is not affiliated with these manufacturers.", "公式・非公式は接続方法の区分です。OpenMimi はこれらのメーカーと提携していません。")}</p>
      </header>
      {data === null && <p className="notice bad" role="status">{T("Couldn’t load your configured sources. Showing supported devices.", "設定済みの接続先を読み込めなかったため、対応機種を表示しています。")}</p>}
      <div className="recorder-grid">
        {families(data).map(({ provider, name, models, capabilities, paths, sources }) => (
          <section key={provider} className={sources.length ? "connected" : ""}>
            <header><div><h2>{name}</h2><small>{models.join(" · ")}</small></div>
              {!sources.length && data !== undefined && <a className="button" href={guide} target="_blank" rel="noopener" aria-label={T(`Set up ${name}`, `${name} を設定`)}>{T("Set up", "設定する")}</a>}
            </header>
            <p className="recorder-features">{capabilities.map((k) => labels[k]).join(" · ")}</p>
            {paths.some((d) => d.official) && <div className="recorder-path"><span className="pill">{T("Official", "公式")}</span>{paths.filter((d) => d.official && d.state !== "stub").map((d) => d.name).join(" · ")}</div>}
            {paths.filter((d) => d.unofficial).map((d) => <div key={d.id} className="recorder-path"><span className="pill">{T("Unofficial", "非公式")}</span>{d.experimental && <span className="pill">{T("Experimental", "実験的")}</span>}{d.name}</div>)}
            {paths.filter((d) => d.state === "stub").map((d) => <small key={d.id}>{d.name} · {T("Requires partner access. Not yet available.", "パートナー権限が必要です。現在は利用できません。")}</small>)}
            {sources.map((source) => <RecorderPanel key={source.id} source={source} adapters={paths.filter((d) => source.paths.includes(d.id))} />)}
          </section>
        ))}
      </div>
    </div>
  );
}
