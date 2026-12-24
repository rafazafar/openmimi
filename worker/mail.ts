import type { UserSettings } from "../shared/accounts";
import { oneMeeting, reach } from "./access";

/** Emails go through Resend. Links in them need an address, because work in the background has no request to take it from. */
export const usesMail = (env: Env) => Boolean(env.RESEND_API_KEY && env.EMAIL_FROM && env.APP_URL);
type Topic = "mailReady" | "mailShared" | "mailComments";
type Mail = { subject: string; lines: string[]; button: string; path: string };
type Two = { en: Mail; ja: Mail };
const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const short = (s: string, max: number) =>
  (s.length > max ? `${s.slice(0, max)}…` : s).replace(/[\r\n]+/g, " ");

/** Emails one person, unless they turned this kind off. `key` names the event, so a repeated step does not send it twice. */
async function send(env: Env, to: string, topic: Topic, key: string, mail: Two) {
  const u = await env.DB.prepare("SELECT email, settings FROM users WHERE id = ? AND email LIKE '%@%'")
      .bind(to)
      .first<{ email: string; settings: string }>(),
    s = u && (JSON.parse(u.settings) as UserSettings);
  if (!u || !s || s[topic] === false) return;
  const ja = s.mailLanguage === "ja",
    m = ja ? mail.ja : mail.en,
    base = env.APP_URL.replace(/\/+$/, ""),
    link = base + m.path,
    off = `${base}/settings/notification`,
    foot = ja ? "通知の設定を変更" : "Change what you are emailed about";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
      "idempotency-key": `${key}/${to}`,
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [u.email],
      subject: m.subject,
      text: [...m.lines, `${m.button}: ${link}`, `${foot}: ${off}`].join("\n\n"),
      html: `<div style="font:15px/1.6 -apple-system,'Segoe UI','Hiragino Sans','Noto Sans JP',sans-serif;color:#05080d;max-width:560px">${m.lines.map((l) => `<p>${escape(l)}</p>`).join("")}<p style="margin:24px 0"><a href="${escape(link)}" style="display:inline-block;padding:8px 16px;border-radius:6px;background:#2272da;color:#fff;text-decoration:none">${escape(m.button)}</a></p><p style="font-size:12px"><a href="${escape(off)}" style="color:#69727c">${escape(foot)}</a></p></div>`,
    }),
  });
  if (!res.ok) throw new Error(`Resend returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/** Tells the owner that a new recording is finished, or could not be transcribed. */
export async function mailReady(env: Env, id: string, run: string) {
  if (!usesMail(env)) return;
  const m = await env.DB.prepare(
    "SELECT COALESCE(title, summary->>'title', filename) AS name, owner_id AS owner, status, summary IS NOT NULL AS written FROM meetings WHERE id = ? AND run_id = ? AND deleted_at IS NULL",
  )
    .bind(id, run)
    .first<{ name: string; owner: string | null; status: string; written: number }>();
  if (!m?.owner) return;
  const path = `/m/${id}`,
    name = short(m.name, 150),
    failed = m.status === "failed";
  await send(env, m.owner, "mailReady", `ready/${run}`, {
    en: {
      subject: failed ? `Transcription failed: ${name}` : `Ready: ${name}`,
      lines: [
        failed
          ? `“${name}” could not be transcribed. Open it to see why and try again.`
          : `The ${m.written ? "transcript and minutes" : "transcript"} of “${name}” ${m.written ? "are" : "is"} ready.`,
      ],
      button: "Open record",
      path,
    },
    ja: {
      subject: failed ? `文字起こしに失敗しました：${name}` : `準備ができました：${name}`,
      lines: [
        failed
          ? `「${name}」を文字起こしできませんでした。記録を開いて、原因を確認してからもう一度お試しください。`
          : `「${name}」の${m.written ? "文字起こしと議事録" : "文字起こし"}が完了しました。`,
      ],
      button: "記録を開く",
      path,
    },
  });
}

export async function mailShared(
  env: Env,
  by: { name: string },
  to: string,
  kind: "folder" | "meeting",
  id: string,
) {
  if (!usesMail(env)) return;
  const project =
    kind === "folder" &&
    (await env.DB.prepare("SELECT 1 FROM folders WHERE id = ? AND parent_id IS NULL").bind(id).first()) !==
      null;
  const name = short(
      (await env.DB.prepare(
        kind === "folder"
          ? "SELECT name FROM folders WHERE id = ?"
          : "SELECT COALESCE(title, summary->>'title', filename) AS name FROM meetings WHERE id = ?",
      )
        .bind(id)
        .first<string>("name")) ?? "",
      150,
    ),
    path = `${kind === "folder" ? "/folders/" : "/m/"}${id}`;
  await send(env, to, "mailShared", `shared/${id}/${Math.floor(Date.now() / 86_400_000)}`, {
    en: {
      subject: `${by.name} shared “${name}” with you`,
      lines: [
        `${by.name} gave you access to the ${project ? "project" : kind === "folder" ? "folder" : "record"} “${name}”.`,
      ],
      button: project ? "Open project" : kind === "folder" ? "Open folder" : "Open record",
      path,
    },
    ja: {
      subject: `${by.name}さんが「${name}」を共有しました`,
      lines: [
        `${by.name}さんが${project ? "プロジェクト" : kind === "folder" ? "フォルダ" : "記録"}「${name}」へのアクセス権を付与しました。`,
      ],
      button: project ? "プロジェクトを開く" : kind === "folder" ? "フォルダを開く" : "記録を開く",
      path,
    },
  });
}

/** Tells the owner of a record about a comment, and everyone in the thread about a reply. */
export async function mailComment(env: Env, by: { id: string; name: string }, id: string, comment: string) {
  if (!usesMail(env)) return;
  const { results } = await env.DB.prepare(
    `SELECT owner_id AS who FROM meetings WHERE id = ?1 UNION
    SELECT c.user_id FROM comments c JOIN comments n ON n.id = ?2 WHERE n.parent_id IS NOT NULL AND (c.id = n.parent_id OR c.parent_id = n.parent_id)`,
  )
    .bind(id, comment)
    .all<{ who: string | null }>();
  const said = await env.DB.prepare("SELECT text FROM comments WHERE id = ?")
    .bind(comment)
    .first<string>("text");
  for (const { who } of results)
    if (who && who !== by.id && said !== null)
      try {
        // Someone in the thread may have lost access since.
        const m = await oneMeeting(env.DB, await reach(env.DB, { id: who }), id);
        if (!m || m.deletedAt) continue;
        const name = short(m.name, 150),
          text = short(said, 500),
          path = `/m/${id}`;
        await send(env, who, "mailComments", `comment/${comment}`, {
          en: {
            subject: `${by.name} commented on “${name}”`,
            lines: [`${by.name} commented on “${name}”:`, text],
            button: "Open record",
            path,
          },
          ja: {
            subject: `${by.name}さんが「${name}」にコメントしました`,
            lines: [`${by.name}さんが「${name}」にコメントしました。`, text],
            button: "記録を開く",
            path,
          },
        });
      } catch (e) {
        console.error("An email was not sent", comment, e);
      }
}
/** Runs after the reply, because nobody should wait for an email or see it fail. */
export const later = (c: { executionCtx: Pick<ExecutionContext, "waitUntil"> }, job: Promise<void>) =>
  c.executionCtx.waitUntil(job.catch((e) => console.error("An email was not sent", e)));
