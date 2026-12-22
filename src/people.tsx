import { useEffect, useMemo, useState } from "react";
import { type Level, LINK_DAYS, type Person, type PublicLink, type Sharing } from "../shared/types";
import { api } from "./api";
import { message, T, when } from "./prefs";
import { useApp } from "./store";
import { Checkbox, Dialog, Icon, IconButton, Select } from "./ui";

/** Picks the same colour for a person every time. */
const tone = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 6;
export const pictureOf = (p: Person) => (p.picture === null ? null : `/api/people/${p.id}/picture?v=${p.picture}`);
export function Avatar({ person, size = 20 }: { person: Person | null | undefined; size?: number }) {
  const src = person && pictureOf(person), box = { width: size, height: size, fontSize: size * 0.48 };
  return src ? <img className="avatar" src={src} alt="" style={box} /> : <span className={`avatar tone-${person ? tone(person.id) : 5}`} style={box} aria-hidden="true">{person ? [...person.name][0]?.toUpperCase() : <Icon n="people" size={size * 0.6} />}</span>;
}
export function Creator({ id }: { id: string | null }) {
  const { person } = useApp(), p = person(id);
  return p ? <span className="creator" title={p.email ?? p.name}><Avatar person={p} size={18} /><span>{p.name}</span></span> : <>--</>;
}
/** What to say when something needs to know who people are. */
export const needsAccounts = () => T("Needs personal accounts. Set up sign-in with Cloudflare Access.", "個人アカウントが必要です。Cloudflare Access のサインインを設定してください。");

/** Scales a chosen picture down to a small square before it is sent. */
export async function squarePicture(file: File, side = 256): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error(T("This file is not a picture.", "このファイルは画像ではありません。")); });
  const canvas = document.createElement("canvas"), from = Math.min(image.width, image.height);
  canvas.width = canvas.height = side;
  canvas.getContext("2d")!.drawImage(image, (image.width - from) / 2, (image.height - from) / 2, from, from, 0, 0, side, side);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture could not be read."))), "image/png"));
}

/** The link that opens one record for anyone, without signing in. */
function PublicAccess({ id }: { id: string }) {
  const { session, say } = useApp(), allowed = session.workspace?.publicLinks ?? false, [link, setLink] = useState<PublicLink | null>(null), [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  useEffect(() => { let stale = false; api.publicLink(id).then((l) => { if (!stale) { setLink(l); setReady(true); } }, (e) => { if (!stale) setProblem(message(e)); }); return () => { stale = true; }; }, [id]);
  const run = async (job: () => Promise<PublicLink | null>) => { setBusy(true); setProblem(""); try { setLink(await job()); } catch (e) { setProblem(message(e)); } finally { setBusy(false); } };
  const over = link?.expiresAt != null && link.expiresAt < Date.now(), choices = [...LINK_DAYS.map((d) => [String(d), T(`For ${d} days`, `${d}日間`)] as const), ["never", T("Until turned off", "無効にするまで")] as const];
  const extend = (d: string) => run(() => api.setPublicLink(id, link!.media, d === "never" ? null : Number(d)));
  const state = !allowed ? T("Turned off for this workspace. An admin can turn it on under Workspace settings, Preferences.", "このワークスペースでは無効です。管理者がワークスペース設定の「環境設定」で有効にできます。") : !link ? T("Nobody outside the workspace can open it.", "ワークスペース外のユーザーは開けません。")
    : over ? T("The link has expired.", "リンクの有効期限が切れています。") : link.expiresAt === null ? T("Anyone with the link can view it.", "リンクを知っている人は誰でも閲覧できます。") : T(`Anyone with the link can view it until ${when(link.expiresAt)}.`, `${when(link.expiresAt)} まで、リンクを知っている人は誰でも閲覧できます。`);
  return <>
    <h3>{T("Public link", "公開リンク")}</h3>
    <ul aria-busy={!ready || busy}><li><span className={`general ${link && allowed && !over ? "" : "closed"}`}><Icon n={link && allowed && !over ? "globe" : "lock"} /></span><span><b>{T("Anyone with the link", "リンクを知っている全員")}</b><small>{state}</small></span>
      {ready && (link ? <button type="button" className="button" disabled={busy} onClick={() => void run(async () => { await api.removePublicLink(id); return null; })}>{T("Turn off", "無効にする")}</button> : allowed && <button type="button" className="button" disabled={busy} onClick={() => void run(() => api.setPublicLink(id, false, 30))}>{T("Create link", "リンクを作成")}</button>)}</li></ul>
    {link && allowed && <div className="public-link">
      <label><Checkbox on={link.media} label={T("Include the recording", "録音を含める")} onChange={(media) => void run(() => api.setPublicLink(id, media))} />{T("Include the recording", "録音を含める")}</label>
      <Select aria-label={T("Link expires", "リンクの有効期限")} value="" options={[["", T("Change expiry", "期限を変更")], ...choices]} onChange={(d) => { if (d) void extend(d); }} disabled={busy} />
      <button type="button" className="button" onClick={() => void navigator.clipboard.writeText(location.origin + link.path).then(() => say(T("Public link copied.", "公開リンクをコピーしました。")))}><Icon n="link" />{T("Copy public link", "公開リンクをコピー")}</button></div>}
    {problem && <p role="alert" className="problem">{problem}</p>}
  </>;
}

type Shared = { kind: "folders" | "meetings"; id: string; name: string };
export function ShareDialog({ kind, id, name }: Shared) {
  const { show, people, person, session, changed, say } = useApp(), [now, setNow] = useState<Sharing | null>(null), [problem, setProblem] = useState(""), [find, setFind] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { let stale = false; api.sharing(kind, id).then((s) => { if (!stale) setNow(s); }, (e) => { if (!stale) setProblem(message(e)); }); return () => { stale = true; }; }, [kind, id]);
  const me = session.me!.id, levels = [["2", T("Can edit", "編集可")], ["1", T("Can view", "閲覧可")]] as const;
  const change = async (job: Promise<unknown>) => { setBusy(true); setProblem(""); try { await job; setNow(await api.sharing(kind, id)); } catch (e) { setProblem(message(e)); } finally { setBusy(false); changed(); } };
  const give = (who: string, level: Level) => change(api.share(kind, id, who, level));
  const words = find.trim().toLowerCase(), inside = new Set([now?.ownerId, ...(now?.people.map((p) => p.id) ?? [])]);
  const others = useMemo(() => people.filter((p) => !inside.has(p.id) && `${p.name} ${p.email}`.toLowerCase().includes(words)), [people, words, now]);
  const mayClose = now !== null && (now.ownerId === null || now.ownerId === me), owner = person(now?.ownerId ?? null), limited = now !== null && now.ceiling < now.everyone;
  const row = (p: Person | undefined, right: React.ReactNode) => p && <li key={p.id}><Avatar person={p} size={32} /><span><b>{p.name}{p.id === me && T(" (you)", "（自分）")}</b><small>{p.email}</small></span>{right}</li>;
  return (
    <Dialog title={T(`Share “${name}”`, `「${name}」を共有`)} onClose={() => show(null)} onSubmit={() => { if (words && others[0]) { void give(others[0].id, 1); setFind(""); } }}
      actions={<><button type="button" className="button" onClick={() => void navigator.clipboard.writeText(`${location.origin}/${kind === "folders" ? "folders" : "m"}/${id}`).then(() => say(T("Link copied.", "リンクをコピーしました。")))}><Icon n="link" />{T("Copy link", "リンクをコピー")}</button><button type="button" className="button primary" onClick={() => show(null)}>{T("Done", "完了")}</button></>}>
      <div className="share">
        <label className="search"><Icon n="search" /><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={T("Add people by name or email", "名前またはメールアドレスで追加")} aria-label={T("Add people", "ユーザーを追加")} /></label>
        {words && <ul className="found">{others.slice(0, 6).map((p) => <li key={p.id}><button type="button" disabled={busy} onClick={() => { void give(p.id, 1); setFind(""); }}><Avatar person={p} size={28} /><span><b>{p.name}</b><small>{p.email}</small></span><Icon n="plus" /></button></li>)}
          {!others.length && <li className="hint">{T("Nobody else matches. People appear here after they sign in for the first time.", "該当するユーザーはいません。一度サインインしたユーザーがここに表示されます。")}</li>}</ul>}
        {problem && <p role="alert" className="problem">{problem}</p>}
        <h3>{T("People with access", "アクセスできるユーザー")}</h3>
        <ul aria-busy={!now || busy}>
          {row(owner, <small>{T("Owner", "オーナー")}</small>)}
          {now?.people.map((p) => row(person(p.id), p.inherited ? <small title={T("Set on a folder above", "上のフォルダで設定されています")}>{p.level === 2 ? levels[0][1] : levels[1][1]} · {T("from folder", "フォルダから継承")}</small>
            : <><Select aria-label={T("Access", "権限")} value={String(p.level) as "1" | "2"} options={levels} onChange={(l) => void give(p.id, Number(l) as Level)} disabled={busy} /><IconButton icon="x" size={14} label={T("Remove", "削除")} disabled={busy} onClick={() => void give(p.id, 0)} /></>))}
          {now && !owner && !now.people.length && <li className="hint">{T("Nobody has been added by name.", "個別に追加されたユーザーはいません。")}</li>}
        </ul>
        <h3>{T("General access", "全体のアクセス権")}</h3>
        <ul><li><span className={`general ${now?.everyone ? "" : "closed"}`}><Icon n={now?.everyone ? "globe" : "lock"} /></span><span><b>{T("Everyone in the workspace", "ワークスペースの全員")}</b><small>{limited ? T("A folder above allows less, so that applies.", "上のフォルダの設定が優先されます。") : now?.everyone === 0 ? T("Only people with access can open it.", "アクセスできるユーザーだけが開けます。") : T("Anyone who can sign in can open it.", "サインインできる人は誰でも開けます。")}</small></span>
          {now && <Select aria-label={T("Everyone in the workspace", "ワークスペースの全員")} value={String(now.everyone) as "0" | "1" | "2"} options={[...levels, ["0", T("No access", "アクセス不可")]]} disabled={!mayClose || busy} onChange={(l) => void change(api.shareAll(kind, id, Number(l) as Level))} />}</li></ul>
        {now && !mayClose && <p className="hint">{T("Only the owner can change general access.", "全体のアクセス権を変更できるのはオーナーだけです。")}</p>}
        {kind === "meetings" && mayClose && <PublicAccess id={id} />}
      </div>
    </Dialog>
  );
}
