import { type ReactNode, useEffect, useMemo, useState } from "react";
import { renderSVG } from "uqr";
import { type LinkChange, LINK_DAYS, type PublicLink } from "../shared/sharing";
import { sharingApi } from "./api/sharing";
import { message, T, when } from "./prefs";
import { Toggle } from "./SettingsControls";
import { useApp } from "./store";
import { Checkbox, Dialog, Icon, type IconName, Link, Select } from "./ui";

/** Where a link can be passed on. The logos are from Simple Icons. */
const PLACES: { name: string; color: string; to: (url: string) => string; d: string }[] = [
  {
    name: "X",
    color: "var(--ink)",
    to: (u) => `https://x.com/intent/post?url=${u}`,
    d: "M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z",
  },
  {
    name: "Facebook",
    color: "#0866ff",
    to: (u) => `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    d: "M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z",
  },
  {
    name: "LinkedIn",
    color: "#0a66c2",
    to: (u) => `https://www.linkedin.com/sharing/share-offsite/?url=${u}`,
    d: "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z",
  },
  {
    name: "LINE",
    color: "#00b900",
    to: (u) => `https://social-plugins.line.me/lineit/share?url=${u}`,
    d: "M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314",
  },
  {
    name: "WhatsApp",
    color: "#25d366",
    to: (u) => `https://wa.me/?text=${u}`,
    d: "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z",
  },
];

/** Shares one record with anyone who has the link. */
export function PublicShare({
  textOnly,
  id,
  video,
  tabs,
  at,
}: {
  textOnly: boolean;
  id: string;
  video: boolean;
  tabs: ReactNode;
  at?: Element | null;
}) {
  const { session, say, show, changed } = useApp(),
    allowed = session.workspace?.publicLinks ?? false,
    [link, setLink] = useState<PublicLink | null | undefined>(undefined),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState(""),
    [secret, setSecret] = useState<string | null>(null),
    [qr, setQr] = useState(false);
  useEffect(() => {
    let stale = false;
    sharingApi.publicLink(id).then(
      (l) => {
        if (!stale) setLink(l);
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [id]);
  const run = async (job: () => Promise<PublicLink | null>) => {
    setBusy(true);
    setProblem("");
    try {
      setLink(await job());
      changed();
      return true;
    } catch (e) {
      setProblem(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const set = (change: LinkChange) => run(() => sharingApi.setPublicLink(id, change)),
    on = Boolean(link) && allowed,
    over = link?.expiresAt != null && link.expiresAt < Date.now(),
    url = link ? location.origin + link.path : "";
  const code = useMemo(
    () =>
      qr && url
        ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(url, { border: 2 }))}`
        : "",
    [qr, url],
  );
  const savePassword = async () => {
    const p = secret?.trim();
    if (p && (await set({ password: p }))) {
      setSecret(null);
      say(T("Password saved.", "パスワードを保存しました。"));
    }
  };
  const part = (k: "transcript" | "notes", icon: IconName, name: string) => (
    <label className="part-choice">
      <Icon n={icon} size={18} />
      <span>{name}</span>
      <Checkbox
        on={link![k]}
        label={name}
        onChange={(v) => {
          if (!busy) void set({ [k]: v });
        }}
      />
    </label>
  );
  return (
    <Dialog
      title={T("Share publicly", "公開で共有")}
      head={tabs}
      at={at}
      onClose={() => show(null)}
      onSubmit={() => void savePassword()}
    >
      <div className="public-share" aria-busy={link === undefined || busy}>
        <div className="public-head">
          <Icon n="globe" size={28} />
          <span>
            <b>{T("Public sharing", "公開共有")}</b>
            <small>
              {!allowed
                ? T(
                    "Public links are off. An admin can enable them in Workspace settings > Security.",
                    "公開リンクは無効です。管理者は「ワークスペース設定」の「セキュリティ」で有効にできます。",
                  )
                : over
                  ? T(
                      "The link has expired. Choose a new expiration below.",
                      "リンクの有効期限が切れています。下で新しい期限を選んでください。",
                    )
                  : T(
                      "Anyone with the link can view without login.",
                      "リンクを知っている人は、ログインせずに閲覧できます。",
                    )}
            </small>
          </span>
          <Toggle
            on={on}
            label={T("Public sharing", "公開共有")}
            why={
              problem ||
              T(
                "An admin can turn on public links in the workspace settings, under Security.",
                "管理者がワークスペースのセキュリティ設定で公開リンクを有効にできます。",
              )
            }
            onChange={
              allowed && link !== undefined && !busy
                ? (v) => {
                    setSecret(null);
                    void run(async () => {
                      if (v) return sharingApi.setPublicLink(id, {});
                      await sharingApi.removePublicLink(id);
                      return null;
                    });
                  }
                : undefined
            }
          />
        </div>
        {!allowed && session.admin && (
          <Link className="button" to="/settings/security" onClick={() => show(null)}>
            {T("Open security settings", "ワークスペースのセキュリティ設定を開く")}
          </Link>
        )}
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
        {on && link && (
          <>
            <h3>{T("What do you want to share?", "共有する内容")}</h3>
            <div className="part-choices">
              {part("transcript", "text", T("Transcript", "文字起こし"))}
              {part("notes", "list", T("Minutes", "議事録"))}
            </div>
            <button
              type="button"
              className="button primary copy-link"
              onClick={() =>
                void navigator.clipboard.writeText(url).then(
                  () => say(T("Link copied.", "リンクをコピーしました。")),
                  () =>
                    setProblem(
                      T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"),
                    ),
                )
              }
            >
              {T("Copy Link", "リンクをコピー")}
            </button>
            {!textOnly && (
              <div className="option">
                <span>{video ? T("Hide video", "動画を非表示") : T("Hide audio", "音声を非表示")}</span>
                <Toggle
                  on={!link.media}
                  label={video ? T("Hide video", "動画を非表示") : T("Hide audio", "音声を非表示")}
                  onChange={(v) => {
                    if (!busy) void set({ media: !v });
                  }}
                />
              </div>
            )}
            <div className="option">
              <span>{T("Link expiration", "リンクの有効期限")}</span>
              <Select
                aria-label={T("Link expiration", "リンクの有効期限")}
                disabled={busy}
                value={link.expiresAt === null ? "never" : "now"}
                onChange={(d) => {
                  if (d !== "now") void set({ days: d === "never" ? null : Number(d) });
                }}
                options={[
                  ...(link.expiresAt === null ? [] : [["now", when(link.expiresAt).slice(0, 10)] as const]),
                  ["never", T("Never", "なし")],
                  ...LINK_DAYS.map((d) => [String(d), T(`${d} days`, `${d}日間`)] as const),
                ]}
              />
            </div>
            <div className="option">
              <span>{link.locked ? T("Password", "パスワード") : T("Add password", "パスワードを追加")}</span>
              {link.locked && secret === null && (
                <button type="button" className="link" onClick={() => setSecret("")}>
                  {T("Change", "変更")}
                </button>
              )}
              <Toggle
                on={link.locked || secret !== null}
                label={T("Password", "パスワード")}
                onChange={(v) => {
                  if (busy) return;
                  setSecret(v ? "" : null);
                  if (!v && link.locked) void set({ password: null });
                }}
              />
            </div>
            {secret !== null && (
              <div className="secret">
                <input
                  autoFocus
                  type="text"
                  autoComplete="off"
                  maxLength={100}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={T("Enter a password", "パスワードを入力")}
                  aria-label={T("New password", "新しいパスワード")}
                />
                <button className="button primary" disabled={!secret.trim() || busy}>
                  {T("Save", "保存")}
                </button>
              </div>
            )}
            {qr && <img className="qr" src={code} alt={T("QR code of the link", "リンクのQRコード")} />}
            <footer className="places">
              <button
                type="button"
                title={T("QR code", "QRコード")}
                aria-label={T("QR code", "QRコード")}
                aria-pressed={qr}
                onClick={() => setQr(!qr)}
              >
                <Icon n="qr" size={20} />
              </button>
              {PLACES.map((p) => (
                <a
                  key={p.name}
                  href={p.to(encodeURIComponent(url))}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={p.name}
                  aria-label={T(`Share on ${p.name}`, `${p.name}で共有`)}
                >
                  <svg viewBox="0 0 24 24" width="20" height="20" fill={p.color} aria-hidden="true">
                    <path d={p.d} />
                  </svg>
                </a>
              ))}
            </footer>
          </>
        )}
      </div>
    </Dialog>
  );
}
